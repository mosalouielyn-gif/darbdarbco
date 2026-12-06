<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class RestockRequestBatchTest extends TestCase
{
    use RefreshDatabase;

    public function test_batch_rejects_duplicate_inventory_items_without_partial_requests_or_notifications(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $itemId = $this->createLowStockItem('BATCH-DUPLICATE');

        $this->actingAs($bookkeeper, 'web')->postJson('/api/restock-requests', [
            'requests' => [
                $this->requestPayload($itemId, 'Fertilizers'),
                $this->requestPayload($itemId, 'Fertilizers'),
            ],
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('requests.1.item_id');

        $this->assertDatabaseCount('restock_requests', 0);
        $this->assertDatabaseCount('notifications', 0);
        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 3]);
    }

    public function test_batch_creates_unique_requests_and_manager_notifications_in_one_submission(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $firstItemId = $this->createLowStockItem('BATCH-ITEM-001');
        $secondItemId = $this->createLowStockItem('BATCH-ITEM-002');

        $response = $this->actingAs($bookkeeper, 'web')->postJson('/api/restock-requests', [
            'requests' => [
                $this->requestPayload($firstItemId, 'Fertilizers'),
                $this->requestPayload($secondItemId, 'Packaging'),
            ],
        ]);

        $itemReferenceColumn = Schema::hasColumn('restock_requests', 'item_id') ? 'item_id' : 'inventory_item_id';
        $response->assertCreated()
            ->assertJsonCount(2, 'requests')
            ->assertJsonPath("requests.0.{$itemReferenceColumn}", $firstItemId)
            ->assertJsonPath("requests.1.{$itemReferenceColumn}", $secondItemId);

        $savedRequests = $response->json('requests');
        $this->assertNotSame($savedRequests[0]['request_no'], $savedRequests[1]['request_no']);
        $this->assertDatabaseCount('restock_requests', 2);
        $this->assertDatabaseCount('notifications', 2);
        $this->assertCount(2, $manager->notifications);
        $this->assertDatabaseHas('inventory_items', ['id' => $firstItemId, 'on_hand' => 3]);
        $this->assertDatabaseHas('inventory_items', ['id' => $secondItemId, 'on_hand' => 3]);
    }

    private function createLowStockItem(string $itemCode): int
    {
        return (int) DB::table('inventory_items')->insertGetId([
            'item_code' => $itemCode,
            'name' => "Test material {$itemCode}",
            'category' => 'Farm Materials',
            'unit' => 'kg',
            'on_hand' => 3,
            'minimum_stock' => 10,
            'unit_cost' => 5,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * @return array<string, int|float|string>
     */
    private function requestPayload(int $itemId, string $category): array
    {
        return [
            'item_id' => $itemId,
            'material_name' => "Test material {$itemId}",
            'category' => $category,
            'current_quantity' => 3,
            'minimum_stock' => 10,
            'requested_quantity' => 50,
            'priority' => 'Normal',
            'reason' => 'Current stock is below the minimum level.',
        ];
    }
}
