<?php

namespace Tests\Feature\Api;

use App\Models\User;
use App\Notifications\InventoryItemUpdated;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class InventoryItemUpdateNotificationTest extends TestCase
{
    use RefreshDatabase;

    public function test_successful_edit_preserves_material_id_and_notifies_only_active_managers_with_audit_details(): void
    {
        $this->freezeTime();
        $bookkeeper = $this->bookkeeper();
        $manager = $this->manager();
        $secondManager = $this->manager('Second Manager');
        $inactiveManager = User::factory()->create(['role' => 'manager_admin', 'active' => false]);
        $otherRole = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $itemId = $this->createInventoryItem();

        $this->actingAs($bookkeeper, 'web')
            ->putJson("/api/inventory-items/{$itemId}", $this->editedItemPayload($manager))
            ->assertOk()
            ->assertJsonPath('code', 'FERT-005')
            ->assertJsonPath('category', 'New Farm Supplies');

        $this->assertDatabaseHas('inventory_items', [
            'id' => $itemId,
            'item_code' => 'FERT-005',
            'category' => 'New Farm Supplies',
        ]);
        $audit = DB::table('audit_logs')->where('module', 'Inventory')->where('action', 'Updated')->first();
        $this->assertNotNull($audit);
        $this->assertSame($bookkeeper->id, $audit->user_id);
        $this->assertSame($bookkeeper->name, $audit->user_name);
        $this->assertNotEmpty($audit->logged_at);
        $this->assertStringContainsString('Other Supplies', $audit->description);
        $this->assertStringContainsString('New Farm Supplies', $audit->description);
        $this->assertStringContainsString('Correction requested during stock review.', $audit->description);

        $this->assertDatabaseCount('notifications', 2);
        $notification = $manager->notifications()->firstOrFail();
        $this->assertSame(InventoryItemUpdated::class, $notification->type);
        $this->assertSame((int) $audit->id, $notification->data['audit_log_id']);
        $this->assertSame('FERT-005', $notification->data['material_id']);
        $this->assertSame('Banana Plastic Liners Updated', $notification->data['item_name']);
        $this->assertSame($bookkeeper->name, $notification->data['edited_by']);
        $this->assertSame('Correction requested during stock review.', $notification->data['reason']);
        $this->assertSame(['Item Name', 'Category', 'Unit', 'On-Hand Stock', 'Minimum Stock', 'Unit Cost', 'Supplier'], $notification->data['changed_fields']);
        $this->assertSame($notification->data, $secondManager->notifications()->firstOrFail()->data);
        $this->assertCount(0, $inactiveManager->notifications);
        $this->assertCount(0, $otherRole->notifications);
        $this->assertCount(0, $bookkeeper->notifications);
    }

    public function test_repeating_the_same_saved_values_does_not_create_duplicate_manager_notifications(): void
    {
        $this->freezeTime();
        $bookkeeper = $this->bookkeeper();
        $manager = $this->manager();
        $itemId = $this->createInventoryItem();
        $payload = $this->editedItemPayload();

        $this->actingAs($bookkeeper, 'web')->putJson("/api/inventory-items/{$itemId}", $payload)->assertOk();
        $this->travel(1)->seconds();
        $this->putJson("/api/inventory-items/{$itemId}", $payload)->assertOk();

        $this->assertDatabaseCount('notifications', 1);
        $this->assertCount(1, $manager->notifications);
        $this->assertDatabaseCount('audit_logs', 2);
    }

    public function test_missing_edit_reason_returns_422_without_changing_item_or_creating_audit_or_notification(): void
    {
        $bookkeeper = $this->bookkeeper();
        $this->manager();
        $itemId = $this->createInventoryItem();
        $payload = $this->editedItemPayload();
        unset($payload['edit_reason']);

        $this->actingAs($bookkeeper, 'web')
            ->putJson("/api/inventory-items/{$itemId}", $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('edit_reason');

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'item_code' => 'FERT-005', 'category' => 'Other Supplies']);
        $this->assertDatabaseCount('audit_logs', 0);
        $this->assertDatabaseCount('notifications', 0);
    }

    public function test_non_bookkeeper_cannot_update_an_inventory_item_or_create_edit_notifications(): void
    {
        $payrollPersonnel = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $manager = $this->manager();
        $itemId = $this->createInventoryItem();

        $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/inventory-items/{$itemId}", $this->editedItemPayload())
            ->assertForbidden();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'category' => 'Other Supplies']);
        $this->assertDatabaseCount('audit_logs', 0);
        $this->assertDatabaseCount('notifications', 0);
        $this->assertCount(0, $manager->notifications);
    }

    public function test_audit_insert_failure_rolls_back_the_item_update_and_creates_no_notification(): void
    {
        $bookkeeper = $this->bookkeeper();
        $manager = $this->manager();
        $itemId = $this->createInventoryItem();
        DB::unprepared("CREATE TRIGGER reject_inventory_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'test audit failure'); END");

        $this->actingAs($bookkeeper, 'web')
            ->putJson("/api/inventory-items/{$itemId}", $this->editedItemPayload())
            ->assertInternalServerError();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'item_code' => 'FERT-005', 'category' => 'Other Supplies']);
        $this->assertDatabaseCount('audit_logs', 0);
        $this->assertDatabaseCount('notifications', 0);
        $this->assertCount(0, $manager->notifications);
    }

    public function test_notification_insert_failure_rolls_back_the_item_update_and_audit_event(): void
    {
        $bookkeeper = $this->bookkeeper();
        $this->manager();
        $itemId = $this->createInventoryItem();
        DB::unprepared("CREATE TRIGGER reject_inventory_notification BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'test notification failure'); END");

        $this->actingAs($bookkeeper, 'web')
            ->putJson("/api/inventory-items/{$itemId}", $this->editedItemPayload())
            ->assertInternalServerError();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'item_code' => 'FERT-005', 'category' => 'Other Supplies']);
        $this->assertDatabaseCount('audit_logs', 0);
        $this->assertDatabaseCount('notifications', 0);
    }

    private function bookkeeper(): User
    {
        return User::factory()->create([
            'name' => 'Inventory Bookkeeper',
            'role' => 'inventory_bookkeeper',
            'active' => true,
        ]);
    }

    private function manager(string $name = 'Manager User'): User
    {
        return User::factory()->create([
            'name' => $name,
            'role' => 'manager_admin',
            'active' => true,
        ]);
    }

    private function createInventoryItem(): int
    {
        return (int) DB::table('inventory_items')->insertGetId([
            'item_code' => 'FERT-005',
            'name' => 'Banana Plastic Liners',
            'category' => 'Other Supplies',
            'unit' => 'pcs',
            'on_hand' => 12,
            'minimum_stock' => 3,
            'unit_cost' => 25,
            'stock_date' => '2026-11-30',
            'expiry_date' => null,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /** @return array<string, int|float|string|null> */
    private function editedItemPayload(?User $forgedActor = null): array
    {
        return [
            'item_code' => 'FERT-005',
            'name' => 'Banana Plastic Liners Updated',
            'category' => 'New Farm Supplies',
            'unit' => 'kg',
            'on_hand' => 20,
            'minimum_stock' => 4,
            'unit_cost' => 30,
            'stock_date' => '2026-11-30',
            'expiry_date' => null,
            'supplier' => 'Test Supplier',
            'edit_reason' => 'Correction requested during stock review.',
            'user_id' => $forgedActor?->id,
            'user_name' => $forgedActor?->name,
        ];
    }
}
