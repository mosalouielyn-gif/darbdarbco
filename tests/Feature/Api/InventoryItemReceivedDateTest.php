<?php

namespace Tests\Feature\Api;

use App\Models\User;
use DateTimeImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class InventoryItemReceivedDateTest extends TestCase
{
    use RefreshDatabase;

    public static function validReceivedDates(): array
    {
        return [
            'today in Manila' => ['2026-11-30'],
            'yesterday' => ['2026-11-29'],
            'last week' => ['2026-11-23'],
        ];
    }

    #[DataProvider('validReceivedDates')]
    public function test_create_accepts_today_and_past_received_dates_unchanged(string $receivedDate): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T15:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $this->inventoryItemPayload($bookkeeper, $receivedDate))
            ->assertCreated()
            ->assertJsonPath('stock_date', $receivedDate);

        $this->assertDatabaseHas('inventory_items', [
            'item_code' => 'DATE-'.str_replace('-', '', $receivedDate),
            'stock_date' => $receivedDate,
        ]);
    }

    public function test_create_rejects_a_future_received_date_without_creating_inventory_records(): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T15:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $this->inventoryItemPayload($bookkeeper, '2026-12-01'))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('stock_date')
            ->assertJsonPath('errors.stock_date.0', 'Date Received cannot be later than today.');

        $this->assertDatabaseCount('inventory_items', 0);
        $this->assertDatabaseCount('inventory_transactions', 0);
    }

    public function test_create_rejects_an_invalid_calendar_date_without_creating_an_item(): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T15:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $this->inventoryItemPayload($bookkeeper, '2026-02-30'))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('stock_date');

        $this->assertDatabaseCount('inventory_items', 0);
        $this->assertDatabaseCount('inventory_transactions', 0);
    }

    public function test_create_accepts_the_asia_manila_current_date_when_utc_is_on_the_previous_day(): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T17:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $this->inventoryItemPayload($bookkeeper, '2026-12-01'))
            ->assertCreated()
            ->assertJsonPath('stock_date', '2026-12-01');

        $this->assertDatabaseHas('inventory_items', [
            'item_code' => 'DATE-20261201',
            'stock_date' => '2026-12-01',
        ]);
    }

    public static function invalidExpirationDates(): array
    {
        return [
            'past date' => ['2026-11-29', '2026-11-28'],
            'today' => ['2026-11-30', '2026-11-29'],
            'same as received date' => ['2026-11-29', '2026-11-29'],
            'invalid calendar date' => ['2026-02-30', '2026-02-20'],
        ];
    }

    #[DataProvider('invalidExpirationDates')]
    public function test_create_rejects_invalid_expiration_dates_without_creating_records(string $expirationDate, string $receivedDate): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T15:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();
        $payload = $this->inventoryItemPayload($bookkeeper, $receivedDate);
        $payload['expiry_date'] = $expirationDate;

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('expiry_date')
            ->assertJsonPath('errors.expiry_date.0', 'Expiration date must be later than today and the date received.');

        $this->assertDatabaseCount('inventory_items', 0);
        $this->assertDatabaseCount('inventory_transactions', 0);
    }

    public function test_create_accepts_a_future_expiration_date_and_keeps_non_expiring_items_optional(): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T15:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();
        $payload = $this->inventoryItemPayload($bookkeeper, '2026-11-30');
        $payload['expiry_date'] = '2026-12-01';

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $payload)
            ->assertCreated()
            ->assertJsonPath('expiry_date', '2026-12-01');

        $nonExpiringPayload = $this->inventoryItemPayload($bookkeeper, '2026-11-29');
        $nonExpiringPayload['item_code'] = 'DATE-NO-EXPIRY';
        $this->postJson('/api/inventory-items', $nonExpiringPayload)
            ->assertCreated()
            ->assertJsonPath('expiry_date', null);

        $this->assertDatabaseCount('inventory_items', 2);
    }

    public function test_create_uses_the_asia_manila_date_when_rejecting_an_expiration_date(): void
    {
        $this->travelTo(new DateTimeImmutable('2026-11-30T16:00:00+00:00'));
        $bookkeeper = $this->bookkeeper();
        $payload = $this->inventoryItemPayload($bookkeeper, '2026-11-30');
        $payload['expiry_date'] = '2026-12-01';

        $this->actingAs($bookkeeper, 'web')
            ->postJson('/api/inventory-items', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('expiry_date')
            ->assertJsonPath('errors.expiry_date.0', 'Expiration date must be later than today and the date received.');

        $this->assertDatabaseCount('inventory_items', 0);
    }

    private function bookkeeper(): User
    {
        return User::factory()->create([
            'role' => 'inventory_bookkeeper',
            'active' => true,
        ]);
    }

    /**
     * @return array<string, int|float|string|null>
     */
    private function inventoryItemPayload(User $bookkeeper, string $receivedDate): array
    {
        return [
            'item_code' => 'DATE-'.str_replace('-', '', $receivedDate),
            'name' => 'Date validation test item',
            'category' => 'Farm Materials',
            'unit' => 'pcs',
            'on_hand' => 3,
            'minimum_stock' => 1,
            'unit_cost' => 5,
            'stock_date' => $receivedDate,
            'expiry_date' => null,
            'supplier' => 'Test Supplier',
            'notes' => 'Date validation test',
            'user_id' => $bookkeeper->id,
            'user_name' => $bookkeeper->name,
        ];
    }
}
