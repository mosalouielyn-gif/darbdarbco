<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class StockInBatchTest extends TestCase
{
    use RefreshDatabase;

    public function test_bookkeeper_saves_all_batch_rows_and_returns_shared_receipt_with_distinct_references(): void
    {
        $bookkeeper = $this->bookkeeper();
        $firstItemId = $this->createInventoryItem('Batch item A', 4, 'pcs', null);
        $secondItemId = $this->createInventoryItem('Batch item B', 9, 'sack', '2027-01-15');

        $response = $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $this->payload([
                'items' => [
                    $this->line($firstItemId, 3, 12.5, 'Supplier A'),
                    $this->line($secondItemId, 2, 30, 'Supplier B', '2027-03-01'),
                ],
            ]));

        $response->assertOk()
            ->assertJsonPath('receipt_no', 'STIN-BATCH-001')
            ->assertJsonCount(2, 'items')
            ->assertJsonPath('items.0.unit', 'pcs')
            ->assertJsonPath('items.1.unit', 'sack')
            ->assertJsonPath('items.0.receipt_no', 'STIN-BATCH-001')
            ->assertJsonPath('items.1.receipt_no', 'STIN-BATCH-001');

        $references = collect($response->json('items'))->pluck('reference_no');
        $this->assertCount(2, $references->unique());
        $this->assertDatabaseHas('inventory_items', ['id' => $firstItemId, 'on_hand' => 7, 'unit_cost' => 12.5]);
        $this->assertDatabaseHas('inventory_items', ['id' => $secondItemId, 'on_hand' => 11, 'expiry_date' => '2027-03-01', 'supplier' => 'Supplier B']);
        $this->assertDatabaseCount($this->historyTable(), 2);
        $this->assertDatabaseHas('stock_in_batches', [
            'idempotency_key' => 'stock-in-test-001',
            'receipt_no' => 'STIN-BATCH-001',
        ]);
    }

    public function test_invalid_expiration_rolls_back_every_item_and_batch_record(): void
    {
        $bookkeeper = $this->bookkeeper();
        $firstItemId = $this->createInventoryItem('Batch item A', 4, 'pcs', null);
        $nonExpiringItemId = $this->createInventoryItem('Batch item B', 9, 'sack', null);

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $this->payload([
                'items' => [
                    $this->line($firstItemId, 3, 12.5, 'Supplier A'),
                    $this->line($nonExpiringItemId, 2, 30, 'Supplier B', '2027-03-01'),
                ],
            ]))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items');

        $this->assertDatabaseHas('inventory_items', ['id' => $firstItemId, 'on_hand' => 4]);
        $this->assertDatabaseHas('inventory_items', ['id' => $nonExpiringItemId, 'on_hand' => 9]);
        $this->assertDatabaseCount($this->historyTable(), 0);
        $this->assertDatabaseCount('stock_in_batches', 0);
    }

    public function test_batch_writes_shared_receipt_to_stock_transactions_when_that_history_table_is_available(): void
    {
        Schema::create('stock_transactions', function (Blueprint $table): void {
            $table->id();
            $table->string('reference_no')->unique();
            $table->unsignedBigInteger('item_id');
            $table->string('txn_type');
            $table->decimal('quantity', 12, 2);
            $table->decimal('unit_cost', 12, 2);
            $table->string('supplier_name')->nullable();
            $table->text('reason')->nullable();
            $table->unsignedBigInteger('recorded_by')->nullable();
            $table->timestamp('txn_at');
            $table->string('receipt_no')->nullable();
            $table->timestamps();
        });
        $bookkeeper = $this->bookkeeper();
        $itemId = $this->createInventoryItem('Current history schema item', 5, 'kg', null);

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $this->payload([
                'items' => [$this->line($itemId, 2, 10, 'Supplier A')],
            ]))
            ->assertOk();

        $this->assertDatabaseCount('stock_transactions', 1);
        $this->assertDatabaseHas('stock_transactions', [
            'item_id' => $itemId,
            'txn_type' => 'Stock In',
            'quantity' => 2,
            'supplier_name' => 'Supplier A',
            'receipt_no' => 'STIN-BATCH-001',
        ]);
        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 7]);
    }

    public function test_identical_idempotent_replay_returns_saved_result_without_increasing_stock_again(): void
    {
        $bookkeeper = $this->bookkeeper();
        $itemId = $this->createInventoryItem('Replay item', 10, 'kg', null);
        $payload = $this->payload(['items' => [$this->line($itemId, 2, 5, 'Supplier A')]]);

        $firstResponse = $this->actingAs($bookkeeper, 'web')->postJson('/api/inventory-items/stock-in-batch', $payload);
        $replayResponse = $this->actingAs($bookkeeper, 'web')->postJson('/api/inventory-items/stock-in-batch', $payload);

        $firstResponse->assertOk();
        $replayResponse->assertOk()->assertExactJson($firstResponse->json());
        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 12]);
        $this->assertDatabaseCount($this->historyTable(), 1);
        $this->assertDatabaseCount('stock_in_batches', 1);
    }

    public function test_changed_payload_with_an_existing_idempotency_key_returns_conflict(): void
    {
        $bookkeeper = $this->bookkeeper();
        $itemId = $this->createInventoryItem('Replay item', 10, 'kg', null);
        $payload = $this->payload(['items' => [$this->line($itemId, 2, 5, 'Supplier A')]]);

        $this->actingAs($bookkeeper, 'web')->postJson('/api/inventory-items/stock-in-batch', $payload)->assertOk();
        $payload['items'][0]['quantity'] = 3;

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $payload)
            ->assertConflict();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 12]);
        $this->assertDatabaseCount($this->historyTable(), 1);
    }

    public function test_duplicate_inventory_item_ids_and_invalid_quantities_are_rejected_without_writes(): void
    {
        $bookkeeper = $this->bookkeeper();
        $itemId = $this->createInventoryItem('Duplicate item', 10, 'pcs', null);
        $payload = $this->payload([
            'items' => [$this->line($itemId, 1, 2, 'Supplier A'), $this->line($itemId, 2, 3, 'Supplier B')],
        ]);

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.1.inventory_item_id');

        $payload['idempotency_key'] = 'stock-in-test-002';
        $payload['items'] = [$this->line($itemId, 0, 2, 'Supplier A')];
        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.quantity');

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 10]);
        $this->assertDatabaseCount($this->historyTable(), 0);
        $this->assertDatabaseCount('stock_in_batches', 0);
    }

    public function test_batch_endpoint_requires_an_authenticated_inventory_bookkeeper(): void
    {
        $itemId = $this->createInventoryItem('Restricted item', 10, 'pcs', null);
        $payload = $this->payload(['items' => [$this->line($itemId, 1, 2, 'Supplier A')]]);

        $this->postJson('/api/inventory-items/stock-in-batch', $payload)->assertUnauthorized();

        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $this->actingAs($manager, 'web')
            ->postJson('/api/inventory-items/stock-in-batch', $payload)
            ->assertForbidden();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 10]);
        $this->assertDatabaseCount('stock_in_batches', 0);
    }

    private function bookkeeper(): User
    {
        return User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
    }

    private function createInventoryItem(string $name, float $onHand, string $unit, ?string $expiryDate): int
    {
        return (int) DB::table('inventory_items')->insertGetId([
            'item_code' => strtoupper(str_replace(' ', '-', $name)).'-'.uniqid(),
            'name' => $name,
            'category' => 'Test Materials',
            'unit' => $unit,
            'on_hand' => $onHand,
            'minimum_stock' => 0,
            'unit_cost' => 1,
            'stock_date' => '2026-11-21',
            'expiry_date' => $expiryDate,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function historyTable(): string
    {
        return Schema::hasTable('stock_transactions') ? 'stock_transactions' : 'inventory_transactions';
    }

    /** @param array<string, mixed> $overrides */
    private function payload(array $overrides = []): array
    {
        return array_merge([
            'idempotency_key' => 'stock-in-test-001',
            'receipt_no' => 'STIN-BATCH-001',
            'stock_date' => '2026-11-23',
            'notes' => 'Batch receiving test',
            'items' => [],
        ], $overrides);
    }

    private function line(int $itemId, int|float $quantity, int|float $unitCost, string $supplier, ?string $expiryDate = null): array
    {
        return [
            'inventory_item_id' => $itemId,
            'quantity' => $quantity,
            'unit_cost' => $unitCost,
            'supplier' => $supplier,
            'expiry_date' => $expiryDate,
        ];
    }
}
