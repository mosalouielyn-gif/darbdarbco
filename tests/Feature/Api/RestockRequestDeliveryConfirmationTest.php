<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class RestockRequestDeliveryConfirmationTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_bookkeeper_delivery_confirmation_posts_inventory_once_after_manager_approval(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $itemId = DB::table('inventory_items')->insertGetId([
            'item_code' => 'RST-DELIVERY-001',
            'name' => 'Ground Calcium',
            'category' => 'Farm Materials',
            'unit' => 'kg',
            'on_hand' => 4,
            'minimum_stock' => 10,
            'unit_cost' => 80,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $requestId = DB::table('restock_requests')->insertGetId([
            'request_no' => 'RR-DELIVERY-ONCE',
            'inventory_item_id' => $itemId,
            'material_name' => 'Ground Calcium',
            'category' => 'Farm Materials',
            'current_quantity' => 4,
            'requested_quantity' => 8,
            'priority' => 'normal',
            'reason' => 'Below minimum stock.',
            'status' => 'Pending',
            'requested_by' => $bookkeeper->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($manager, 'web')->putJson("/api/restock-requests/{$requestId}/approve")
            ->assertOk()
            ->assertJsonPath('status', 'Approved');

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 4]);

        $this->putJson("/api/restock-requests/{$requestId}/confirm-delivery", [
            'quantity_received' => 8,
            'delivery_reference' => 'DLV-RR-DELIVERY-ONCE',
            'delivery_notes' => 'Shipment checked.',
        ])->assertForbidden();
        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 4]);

        $this->actingAs($bookkeeper, 'web')->putJson("/api/restock-requests/{$requestId}/confirm-delivery", [
            'quantity_received' => 8,
            'delivery_reference' => 'DLV-RR-DELIVERY-ONCE',
            'user_id' => $bookkeeper->id,
            'user_name' => $bookkeeper->name,
        ])->assertOk()->assertJsonPath('status', 'Completed');

        $this->assertDatabaseHas('restock_requests', ['id' => $requestId, 'status' => 'Completed']);
        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 12]);
        $this->assertDatabaseHas('inventory_transactions', [
            'reference_no' => 'DLV-RR-DELIVERY-ONCE',
            'inventory_item_id' => $itemId,
            'transaction_type' => 'Stock In',
            'quantity' => 8,
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'module' => 'Inventory',
            'action' => 'Completed',
            'user_id' => $bookkeeper->id,
            'description' => 'Confirmed delivery for restock request RR-DELIVERY-ONCE',
            'status' => 'Completed',
        ]);
        $this->assertDatabaseCount('inventory_transactions', 1);

        $this->putJson("/api/restock-requests/{$requestId}/confirm-delivery", [
            'quantity_received' => 8,
            'delivery_reference' => 'DLV-RR-DELIVERY-ONCE',
        ])->assertUnprocessable();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 12]);
        $this->assertDatabaseCount('inventory_transactions', 1);
    }

    public function test_delivery_audit_failure_rolls_back_stock_and_request_status(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $itemId = DB::table('inventory_items')->insertGetId([
            'item_code' => 'RST-DELIVERY-ROLLBACK',
            'name' => 'Ground Calcium',
            'category' => 'Farm Materials',
            'unit' => 'kg',
            'on_hand' => 4,
            'minimum_stock' => 10,
            'unit_cost' => 80,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $requestId = DB::table('restock_requests')->insertGetId([
            'request_no' => 'RR-DELIVERY-ROLLBACK',
            'inventory_item_id' => $itemId,
            'material_name' => 'Ground Calcium',
            'category' => 'Farm Materials',
            'current_quantity' => 4,
            'requested_quantity' => 8,
            'priority' => 'normal',
            'reason' => 'Below minimum stock.',
            'status' => 'Approved',
            'requested_by' => $bookkeeper->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::unprepared("CREATE TRIGGER reject_restock_delivery_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit insert blocked'); END");

        $this->actingAs($bookkeeper, 'web')->putJson("/api/restock-requests/{$requestId}/confirm-delivery", [
            'quantity_received' => 8,
            'delivery_reference' => 'DLV-RR-DELIVERY-ROLLBACK',
        ])->assertServerError();

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 4]);
        $this->assertDatabaseHas('restock_requests', ['id' => $requestId, 'status' => 'Approved']);
        $this->assertDatabaseCount('inventory_transactions', 0);
        $this->assertDatabaseCount('audit_logs', 0);
    }

    public function test_separate_deliveries_for_the_same_item_add_each_received_quantity(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $itemId = DB::table('inventory_items')->insertGetId([
            'item_code' => 'RST-DELIVERY-SAME-ITEM',
            'name' => 'Ground Calcium',
            'category' => 'Farm Materials',
            'unit' => 'kg',
            'on_hand' => 4,
            'minimum_stock' => 10,
            'unit_cost' => 80,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $requestIds = [];
        foreach ([['RR-DELIVERY-SAME-ITEM-1', 3], ['RR-DELIVERY-SAME-ITEM-2', 7]] as [$requestNo, $quantity]) {
            $requestIds[] = DB::table('restock_requests')->insertGetId([
                'request_no' => $requestNo,
                'inventory_item_id' => $itemId,
                'material_name' => 'Ground Calcium',
                'category' => 'Farm Materials',
                'current_quantity' => 4,
                'requested_quantity' => $quantity,
                'priority' => 'normal',
                'reason' => 'Below minimum stock.',
                'status' => 'Approved',
                'requested_by' => $bookkeeper->id,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $this->actingAs($bookkeeper, 'web');
        foreach (array_combine($requestIds, [3, 7]) as $requestId => $quantity) {
            $this->putJson("/api/restock-requests/{$requestId}/confirm-delivery", [
                'quantity_received' => $quantity,
                'delivery_reference' => "DLV-{$requestId}",
            ])->assertOk()->assertJsonPath('status', 'Completed');
        }

        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 14]);
        $this->assertDatabaseHas('restock_requests', ['id' => $requestIds[0], 'status' => 'Completed']);
        $this->assertDatabaseHas('restock_requests', ['id' => $requestIds[1], 'status' => 'Completed']);
        $this->assertDatabaseHas('inventory_transactions', [
            'reference_no' => "DLV-{$requestIds[0]}",
            'inventory_item_id' => $itemId,
            'quantity' => 3,
        ]);
        $this->assertDatabaseHas('inventory_transactions', [
            'reference_no' => "DLV-{$requestIds[1]}",
            'inventory_item_id' => $itemId,
            'quantity' => 7,
        ]);
        $this->assertDatabaseCount('inventory_transactions', 2);
        $this->assertDatabaseCount('audit_logs', 2);
    }
}
