<?php

namespace Tests\Feature\Api;

use App\Models\User;
use App\Notifications\RestockRequestDecision;
use App\Notifications\RestockRequestSubmitted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class RestockRequestNotificationTest extends TestCase
{
    use RefreshDatabase;

    public function test_approval_creates_one_persistent_notification_for_the_request_owner_without_changing_stock(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $itemId = DB::table('inventory_items')->insertGetId([
            'item_code' => 'NOTIFY-001',
            'name' => 'Agricultural Insecticide',
            'category' => 'Chemicals',
            'unit' => 'liter',
            'on_hand' => 107,
            'minimum_stock' => 8,
            'unit_cost' => 550,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $requestId = $this->createPendingRequest($bookkeeper, $itemId, 'RR-NOTIFY-APPROVE');

        $this->actingAs($manager, 'web')->putJson("/api/restock-requests/{$requestId}/approve", [
            'user_id' => $bookkeeper->id,
            'user_name' => 'Forged owner',
        ])->assertOk()->assertJsonPath('status', 'Approved');

        $this->assertDatabaseCount('notifications', 1);
        $notification = $bookkeeper->notifications()->firstOrFail();
        $this->assertSame(RestockRequestDecision::class, $notification->type);
        $this->assertSame($requestId, $notification->data['restock_request_id']);
        $this->assertSame('RR-NOTIFY-APPROVE', $notification->data['request_id']);
        $this->assertSame('Agricultural Insecticide', $notification->data['material_name']);
        $this->assertEquals(100.0, $notification->data['requested_quantity']);
        $this->assertSame('Approved', $notification->data['status']);
        $this->assertNotEmpty($notification->data['decided_at']);
        $this->assertDatabaseHas('inventory_items', ['id' => $itemId, 'on_hand' => 107]);

        $this->putJson("/api/restock-requests/{$requestId}/approve")->assertUnprocessable();
        $this->assertDatabaseCount('notifications', 1);
    }

    public function test_return_creates_one_notification_with_rejected_status_for_the_request_owner(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $requestId = $this->createPendingRequest($bookkeeper, null, 'RR-NOTIFY-RETURN');

        $this->actingAs($manager, 'web')->putJson("/api/restock-requests/{$requestId}/return", [
            'reason' => 'Please correct the quantity.',
        ])->assertOk()->assertJsonPath('status', 'Rejected');

        $this->assertDatabaseCount('notifications', 1);
        $notification = $bookkeeper->notifications()->firstOrFail();
        $this->assertSame('Rejected', $notification->data['status']);
        $this->assertSame('Please correct the quantity.', $notification->data['review_notes']);
        $this->assertSame($requestId, $notification->data['restock_request_id']);

        $this->putJson("/api/restock-requests/{$requestId}/return", ['reason' => 'Repeat attempt.'])->assertUnprocessable();
        $this->assertDatabaseCount('notifications', 1);
    }

    public function test_new_restock_request_notifies_only_active_manager_reviewers_and_is_readable_from_their_inbox(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $secondManager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $inactiveManager = User::factory()->create(['role' => 'manager_admin', 'active' => false]);
        $otherRole = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $itemId = $this->createInventoryItemForRequest('NOTIFY-SUBMIT-001');

        $created = $this->actingAs($bookkeeper, 'web')->postJson('/api/restock-requests', [
            'item_id' => $itemId,
            'material_name' => 'Test Restock Material',
            'category' => 'Packaging Materials',
            'requested_quantity' => 100,
            'reason' => 'Stock is below minimum.',
            'user_id' => $manager->id,
            'user_name' => 'Forged Manager Name',
        ])
            ->assertCreated()
            ->assertJsonPath('status', 'Pending')
            ->json();

        $requestId = (int) $created['id'];
        $notification = $manager->notifications()->firstOrFail();
        $secondManagerNotification = $secondManager->notifications()->firstOrFail();

        $this->assertDatabaseCount('notifications', 2);
        $this->assertSame(RestockRequestSubmitted::class, $notification->type);
        $this->assertSame('New Restock Request', $notification->data['title']);
        $this->assertSame($requestId, $notification->data['restock_request_id']);
        $this->assertSame($created['request_no'], $notification->data['request_id']);
        $this->assertSame('Test Restock Material', $notification->data['material_name']);
        $this->assertEquals(100.0, $notification->data['requested_quantity']);
        $this->assertSame($bookkeeper->name, $notification->data['requester_name']);
        $this->assertSame('A new restock request is awaiting review.', $notification->data['message']);
        $this->assertSame('Pending', $notification->data['status']);
        $this->assertNotNull($notification->created_at);
        $this->assertSame($notification->data, $secondManagerNotification->data);
        $this->assertCount(0, $inactiveManager->notifications);
        $this->assertCount(0, $otherRole->notifications);
        $this->assertCount(0, $bookkeeper->notifications);

        $this->actingAs($manager, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1)
            ->assertJsonPath('notifications.0.type', RestockRequestSubmitted::class)
            ->assertJsonPath('notifications.0.data.title', 'New Restock Request')
            ->assertJsonPath('notifications.0.data.request_id', $created['request_no'])
            ->assertJsonPath('notifications.0.data.requester_name', $bookkeeper->name);
        $this->patchJson("/api/restock-request-notifications/{$notification->id}/read")->assertNoContent();
        $this->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 0);

        $this->actingAs($secondManager, 'web')->patchJson('/api/restock-request-notifications/read-all')
            ->assertOk()
            ->assertJsonPath('marked_count', 1)
            ->assertJsonPath('unread_count', 0);

        $this->actingAs($bookkeeper, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('notifications', []);
        $this->patchJson("/api/restock-request-notifications/{$secondManagerNotification->id}/read")->assertNotFound();
        $this->assertNotNull($secondManager->notifications()->findOrFail($secondManagerNotification->id)->read_at);

        $this->putJson("/api/restock-requests/{$requestId}", [
            'item_id' => $itemId,
            'material_name' => 'Test Restock Material',
            'category' => 'Packaging Materials',
            'requested_quantity' => 75,
            'reason' => 'Updated request quantity.',
        ])->assertOk();
        $this->assertDatabaseCount('notifications', 2);
    }

    public function test_failed_restock_creation_does_not_create_a_notification(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $itemId = $this->createInventoryItemForRequest('NOTIFY-SUBMIT-INVALID');

        $this->actingAs($bookkeeper, 'web')->postJson('/api/restock-requests', [
            'item_id' => $itemId,
            'requested_quantity' => 0,
            'reason' => 'Invalid quantity.',
        ])->assertUnprocessable();

        $this->assertDatabaseCount('restock_requests', 0);
        $this->assertDatabaseCount('notifications', 0);
    }

    public function test_notification_insert_failure_rolls_back_the_new_restock_request(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $itemId = $this->createInventoryItemForRequest('NOTIFY-SUBMIT-ROLLBACK');
        DB::unprepared("CREATE TRIGGER reject_notification_insert BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'test notification failure'); END");

        $this->actingAs($bookkeeper, 'web')->postJson('/api/restock-requests', [
            'item_id' => $itemId,
            'requested_quantity' => 25,
            'reason' => 'Test rollback.',
        ])->assertInternalServerError();

        $this->assertDatabaseCount('restock_requests', 0);
        $this->assertDatabaseCount('notifications', 0);
    }

    public function test_notifications_are_only_visible_and_markable_by_the_original_bookkeeper(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $otherBookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $requestId = $this->createPendingRequest($bookkeeper, null, 'RR-NOTIFY-OWNER');

        $this->actingAs($manager, 'web')->putJson("/api/restock-requests/{$requestId}/approve")->assertOk();
        $notification = $bookkeeper->notifications()->firstOrFail();

        $this->actingAs($otherBookkeeper, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('notifications', []);
        $this->patchJson("/api/restock-request-notifications/{$notification->id}/read")->assertNotFound();
        $this->assertNull($bookkeeper->notifications()->firstOrFail()->read_at);

        $this->actingAs($bookkeeper, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1)
            ->assertJsonPath('notifications.0.data.request_id', 'RR-NOTIFY-OWNER')
            ->assertJsonPath('notifications.0.data.restock_request_id', $requestId);
    }

    public function test_bookkeeper_can_mark_notification_read_and_it_remains_available_afterward(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $requestId = $this->createPendingRequest($bookkeeper, null, 'RR-NOTIFY-READ');

        $this->actingAs($manager, 'web')->putJson("/api/restock-requests/{$requestId}/approve")->assertOk();
        $notification = $bookkeeper->notifications()->firstOrFail();

        $this->actingAs($bookkeeper, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1);
        $this->patchJson("/api/restock-request-notifications/{$notification->id}/read")->assertNoContent();

        $this->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 0)
            ->assertJsonPath('notifications.0.data.request_id', 'RR-NOTIFY-READ');
        $this->assertNotNull($bookkeeper->notifications()->firstOrFail()->read_at);
        $this->assertDatabaseCount('notifications', 1);
    }

    public function test_mark_all_as_read_only_updates_the_authenticated_users_unread_notifications(): void
    {
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $otherUser = User::factory()->create(['role' => 'manager_admin', 'active' => true]);

        $financeOfficer->notify(new RestockRequestDecision(['request_id' => 'RR-MARK-ALL-1']));
        $alreadyRead = $financeOfficer->notifications()->latest()->firstOrFail();
        $alreadyRead->markAsRead();
        $alreadyReadAt = $alreadyRead->fresh()->read_at?->toIso8601String();
        $financeOfficer->notify(new RestockRequestDecision(['request_id' => 'RR-MARK-ALL-2']));
        $financeOfficer->notify(new RestockRequestDecision(['request_id' => 'RR-MARK-ALL-3']));
        $otherUser->notify(new RestockRequestDecision(['request_id' => 'RR-OTHER-USER']));

        $unreadIds = $financeOfficer->unreadNotifications()->pluck('id')->all();
        $otherUnread = $otherUser->unreadNotifications()->firstOrFail();

        $this->actingAs($financeOfficer, 'web')->patchJson('/api/restock-request-notifications/read-all')
            ->assertOk()
            ->assertJsonPath('marked_count', 2)
            ->assertJsonPath('unread_count', 0);

        foreach ($unreadIds as $notificationId) {
            $this->assertNotNull($financeOfficer->notifications()->findOrFail($notificationId)->read_at);
        }
        $this->assertSame($alreadyReadAt, $financeOfficer->notifications()->findOrFail($alreadyRead->id)->read_at?->toIso8601String());
        $this->assertNull($otherUser->notifications()->findOrFail($otherUnread->id)->read_at);
        $this->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 0);
    }

    public function test_notification_list_and_read_endpoint_support_owned_notification_types(): void
    {
        $user = User::factory()->create(['role' => 'production_clerk', 'active' => true]);
        $otherUser = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $notificationId = (string) Str::uuid();
        $otherNotificationId = (string) Str::uuid();

        DB::table('notifications')->insert([
            [
                'id' => $notificationId,
                'type' => 'App\\Notifications\\FutureOperationalEvent',
                'notifiable_type' => User::class,
                'notifiable_id' => $user->id,
                'data' => json_encode(['message' => 'A future event.']),
                'read_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $otherNotificationId,
                'type' => 'App\\Notifications\\FutureOperationalEvent',
                'notifiable_type' => User::class,
                'notifiable_id' => $otherUser->id,
                'data' => json_encode(['message' => 'Another account event.']),
                'read_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $this->actingAs($user, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1)
            ->assertJsonPath('notifications.0.id', $notificationId)
            ->assertJsonPath('notifications.0.type', 'App\\Notifications\\FutureOperationalEvent')
            ->assertJsonPath('notifications.0.data.message', 'A future event.');

        $this->patchJson("/api/restock-request-notifications/{$otherNotificationId}/read")->assertNotFound();
        $this->patchJson("/api/restock-request-notifications/{$notificationId}/read")->assertNoContent();
        $this->assertNotNull($user->notifications()->findOrFail($notificationId)->read_at);
        $this->assertNull($otherUser->notifications()->findOrFail($otherNotificationId)->read_at);
    }

    public function test_notification_endpoints_require_an_active_supported_dashboard_role(): void
    {
        $this->getJson('/api/restock-request-notifications')->assertUnauthorized();
        $this->patchJson('/api/restock-request-notifications/read-all')->assertUnauthorized();

        foreach ([
            'production_clerk',
            'inventory_bookkeeper',
            'payroll_personnel',
            'finance_officer',
            'manager_admin',
        ] as $role) {
            $user = User::factory()->create(['role' => $role, 'active' => true]);

            $this->actingAs($user, 'web')->getJson('/api/restock-request-notifications')
                ->assertOk()
                ->assertJsonPath('notifications', [])
                ->assertJsonPath('unread_count', 0);
            $this->patchJson('/api/restock-request-notifications/read-all')
                ->assertOk()
                ->assertJsonPath('marked_count', 0);
        }

        $harvester = User::factory()->create(['role' => 'harvester', 'active' => true]);
        $this->actingAs($harvester, 'web')->getJson('/api/restock-request-notifications')->assertForbidden();
        $this->patchJson('/api/restock-request-notifications/read-all')->assertForbidden();

        $inactiveBookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => false]);
        $this->actingAs($inactiveBookkeeper, 'web')->getJson('/api/restock-request-notifications')->assertForbidden();
        $this->patchJson('/api/restock-request-notifications/read-all')->assertForbidden();
    }

    public function test_cancelling_a_request_does_not_create_a_manager_decision_notification(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $requestId = $this->createPendingRequest($bookkeeper, null, 'RR-NOTIFY-CANCEL');

        $this->actingAs($bookkeeper, 'web')->putJson("/api/restock-requests/{$requestId}/cancel")->assertOk();

        $this->assertDatabaseCount('notifications', 0);
    }

    public function test_failed_notification_insert_rolls_back_the_restock_decision(): void
    {
        $bookkeeper = User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $requestId = $this->createPendingRequest($bookkeeper, null, 'RR-NOTIFY-ROLLBACK');
        DB::unprepared("CREATE TRIGGER reject_restock_notification BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'test notification failure'); END");

        $this->actingAs($manager, 'web')->putJson("/api/restock-requests/{$requestId}/approve")->assertInternalServerError();

        $this->assertDatabaseHas('restock_requests', ['id' => $requestId, 'status' => 'Pending']);
        $this->assertDatabaseCount('notifications', 0);
    }

    private function createPendingRequest(User $bookkeeper, ?int $itemId, string $requestNo): int
    {
        $values = [
            'request_no' => $requestNo,
            'material_name' => 'Agricultural Insecticide',
            'category' => 'Chemicals',
            'current_quantity' => 0,
            'requested_quantity' => 100,
            'priority' => 'normal',
            'reason' => 'Low stock',
            'status' => 'Pending',
            'requested_by' => $bookkeeper->id,
            'created_at' => now(),
            'updated_at' => now(),
        ];

        if (Schema::hasColumn('restock_requests', 'item_id')) {
            $values['item_id'] = $itemId;
        } elseif (Schema::hasColumn('restock_requests', 'inventory_item_id')) {
            $values['inventory_item_id'] = $itemId;
        }

        return (int) DB::table('restock_requests')->insertGetId($values);
    }

    private function createInventoryItemForRequest(string $itemCode): int
    {
        return (int) DB::table('inventory_items')->insertGetId([
            'item_code' => $itemCode,
            'name' => 'Test Restock Material',
            'category' => 'Packaging Materials',
            'unit' => 'pcs',
            'on_hand' => 3,
            'minimum_stock' => 10,
            'unit_cost' => 45,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
