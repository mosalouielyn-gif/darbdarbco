<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Notifications\RestockRequestDecision;
use App\Notifications\RestockRequestSubmitted;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class RestockRequestController extends Controller
{
    public function store(Request $request): JsonResponse
    {
        if (is_array($request->input('requests'))) {
            return $this->storeBatch($request);
        }

        $payload = $this->validatedPayload($request);
        $authenticatedUser = $request->user();
        abort_unless($authenticatedUser instanceof User, 401, 'Authentication is required.');
        $authenticatedUserId = (int) $authenticatedUser->getAuthIdentifier();
        $nameColumn = Schema::hasColumn('users', 'full_name') ? 'full_name' : 'name';
        $authenticatedUserName = Schema::hasColumn('users', $nameColumn)
            ? (string) $authenticatedUser->getAttribute($nameColumn)
            : null;
        $payload['user_id'] = $authenticatedUserId;
        $payload['user_name'] = $authenticatedUserName;

        $inventoryItem = $this->inventoryItemForSnapshot($payload);
        $payload['item_id'] = $inventoryItem->id;
        $requestNo = 'RR-'.now()->format('YmdHis');

        $values = $this->values($payload, $requestNo, true);
        if (Schema::hasColumn('restock_requests', 'current_quantity_at_request')) {
            $values['current_quantity_at_request'] = $inventoryItem->on_hand;
        }
        if (Schema::hasColumn('restock_requests', 'minimum_stock_at_request')) {
            $values['minimum_stock_at_request'] = $inventoryItem->minimum_stock;
        }

        $record = DB::transaction(function () use ($values, $requestNo, $authenticatedUserId, $authenticatedUserName): object {
            $id = DB::table('restock_requests')->insertGetId($values);
            $savedRequest = $this->findRequest($id);

            $this->recordAudit($authenticatedUserId, $authenticatedUserName, 'Created', "Created restock request {$requestNo}");
            $this->notifyActiveRestockReviewers($savedRequest, $authenticatedUserName);

            return $savedRequest;
        });

        return response()->json($record, 201);
    }

    private function storeBatch(Request $request): JsonResponse
    {
        $payload = $request->validate([
            'requests' => ['required', 'array', 'min:1'],
            'requests.*' => ['required', 'array'],
            'requests.*.item_id' => ['required', 'integer', 'distinct', Rule::exists('inventory_items', 'id')],
            'requests.*.material_name' => ['nullable', 'string', 'max:255'],
            'requests.*.category' => ['nullable', 'string', 'max:255'],
            'requests.*.current_quantity' => ['nullable', 'numeric', 'min:0'],
            'requests.*.minimum_stock' => ['nullable', 'numeric', 'min:0'],
            'requests.*.requested_quantity' => ['required', 'numeric', 'min:0.01'],
            'requests.*.priority' => ['nullable', 'string', 'max:50'],
            'requests.*.reason' => ['required', 'string'],
            'requests.*.notes' => ['nullable', 'string'],
        ]);

        $authenticatedUser = $request->user();
        abort_unless($authenticatedUser instanceof User, 401, 'Authentication is required.');
        $authenticatedUserId = (int) $authenticatedUser->getAuthIdentifier();
        $nameColumn = Schema::hasColumn('users', 'full_name') ? 'full_name' : 'name';
        $authenticatedUserName = Schema::hasColumn('users', $nameColumn)
            ? (string) $authenticatedUser->getAttribute($nameColumn)
            : null;

        $records = DB::transaction(function () use ($payload, $authenticatedUserId, $authenticatedUserName): array {
            $createdRequests = [];

            foreach ($payload['requests'] as $requestPayload) {
                $requestPayload['user_id'] = $authenticatedUserId;
                $requestPayload['user_name'] = $authenticatedUserName;

                $inventoryItem = $this->inventoryItemForSnapshot($requestPayload);
                $requestPayload['item_id'] = $inventoryItem->id;
                $requestNo = 'RR-'.now()->format('YmdHis').'-'.strtoupper(Str::random(6));
                $values = $this->values($requestPayload, $requestNo, true);

                if (Schema::hasColumn('restock_requests', 'current_quantity_at_request')) {
                    $values['current_quantity_at_request'] = $inventoryItem->on_hand;
                }
                if (Schema::hasColumn('restock_requests', 'minimum_stock_at_request')) {
                    $values['minimum_stock_at_request'] = $inventoryItem->minimum_stock;
                }

                $id = DB::table('restock_requests')->insertGetId($values);
                $savedRequest = $this->findRequest($id);
                $this->recordAudit($authenticatedUserId, $authenticatedUserName, 'Created', "Created restock request {$requestNo}");
                $this->notifyActiveRestockReviewers($savedRequest, $authenticatedUserName);
                $createdRequests[] = $savedRequest;
            }

            return $createdRequests;
        });

        return response()->json(['requests' => $records], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $current = DB::table('restock_requests')->where('id', $id)->first();
        abort_if(! $current, 404, 'Restock request not found.');
        abort_if(($current->status ?? '') !== 'Pending', 422, 'Only pending restock requests can be edited.');

        $payload = $this->validatedPayload($request);
        DB::table('restock_requests')->where('id', $id)->update($this->values($payload, $current->request_no ?? null, false));

        $record = $this->findRequest($id);
        $this->recordAudit($payload['user_id'] ?? null, $payload['user_name'] ?? null, 'Updated', "Updated restock request {$record->request_no}");

        return response()->json($record);
    }

    public function cancel(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);
        $payload['review_notes'] = 'Cancelled by requester.';

        return response()->json($this->setStatus($id, 'Cancelled', $payload, 'Cancelled'));
    }

    public function approve(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
            'review_notes' => ['nullable', 'string'],
        ]);

        return response()->json($this->setStatus($id, 'Approved', $payload, 'Approved'));
    }

    public function return(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'reason' => ['required', 'string'],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        $payload['review_notes'] = $payload['reason'];

        return response()->json($this->setStatus($id, 'Rejected', $payload, 'Returned'));
    }

    public function confirmDelivery(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'quantity_received' => ['nullable', 'numeric', 'min:0.01'],
            'delivery_reference' => ['nullable', 'string', 'max:255'],
            'delivery_notes' => ['nullable', 'string'],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        return response()->json(DB::transaction(function () use ($id, $payload) {
            $current = DB::table('restock_requests')->where('id', $id)->lockForUpdate()->first();
            abort_if(! $current, 404, 'Restock request not found.');
            abort_if(($current->status ?? '') !== 'Approved', 422, 'Only approved restock requests can be confirmed as delivered.');

            $receivedQuantity = (float) ($payload['quantity_received'] ?? $current->requested_quantity ?? $current->quantity ?? 0);
            abort_if($receivedQuantity <= 0, 422, 'Received quantity must be greater than zero.');

            $updatedBalance = $this->applyDeliveredRestock($current, $payload, $receivedQuantity);

            $values = ['status' => 'Completed'];
            if (Schema::hasColumn('restock_requests', 'updated_at')) {
                $values['updated_at'] = now();
            }
            if (Schema::hasColumn('restock_requests', 'current_quantity')) {
                $values['current_quantity'] = $updatedBalance;
            }
            if (Schema::hasColumn('restock_requests', 'review_notes')) {
                $reference = trim((string) ($payload['delivery_reference'] ?? ''));
                $notes = trim((string) ($payload['delivery_notes'] ?? ''));
                $values['review_notes'] = trim(($current->review_notes ? "{$current->review_notes}\n" : '').'Delivery confirmed'.($reference ? " ({$reference})" : '').($notes ? ": {$notes}" : '.'));
            }

            DB::table('restock_requests')->where('id', $id)->update($values);
            $record = $this->findRequest($id);
            $this->recordAudit($payload['user_id'] ?? null, $payload['user_name'] ?? null, 'Completed', "Confirmed delivery for restock request {$record->request_no}", true);

            return $record;
        }));
    }

    private function validatedPayload(Request $request): array
    {
        $payload = $request->validate([
            'item_id' => ['nullable', 'integer'],
            'material_name' => ['nullable', 'string', 'max:255'],
            'category' => ['nullable', 'string', 'max:255'],
            'current_quantity' => ['nullable', 'numeric', 'min:0'],
            'minimum_stock' => ['nullable', 'numeric', 'min:0'],
            'requested_quantity' => ['required', 'numeric', 'min:0.01'],
            'priority' => ['nullable', 'string', 'max:50'],
            'reason' => ['required', 'string'],
            'notes' => ['nullable', 'string'],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        abort_if(empty($payload['item_id']) && empty($payload['material_name']), 422, 'Please select an inventory item.');

        return $payload;
    }

    private function inventoryItemForSnapshot(array $payload): object
    {
        abort_if(! Schema::hasTable('inventory_items'), 422, 'An inventory item is required to capture stock quantities.');

        $query = DB::table('inventory_items');
        if (! empty($payload['item_id'])) {
            $query->where('id', $payload['item_id']);
        } else {
            $itemNameColumn = Schema::hasColumn('inventory_items', 'item_name') ? 'item_name' : 'name';
            $matches = $query->where($itemNameColumn, trim((string) ($payload['material_name'] ?? '')))
                ->limit(2)
                ->get(['id', 'on_hand', 'minimum_stock']);
            abort_if($matches->count() !== 1, 422, 'Select a uniquely identified inventory item to capture stock quantities.');

            return $matches->first();
        }

        $item = $query->first(['id', 'on_hand', 'minimum_stock']);
        abort_if(! $item, 422, 'The selected inventory item could not be found.');

        return $item;
    }

    private function values(array $payload, ?string $requestNo, bool $creating): array
    {
        $values = [
            'status' => 'Pending',
        ];

        if (Schema::hasColumn('restock_requests', 'updated_at')) {
            $values['updated_at'] = now();
        }
        if ($requestNo && Schema::hasColumn('restock_requests', 'request_no')) {
            $values['request_no'] = $requestNo;
        }
        $itemReferenceColumn = Schema::hasColumn('restock_requests', 'item_id')
            ? 'item_id'
            : (Schema::hasColumn('restock_requests', 'inventory_item_id') ? 'inventory_item_id' : null);
        if ($itemReferenceColumn !== null) {
            $values[$itemReferenceColumn] = $payload['item_id'] ?? null;
        }
        if (Schema::hasColumn('restock_requests', 'material_name')) {
            $values['material_name'] = $payload['material_name'] ?? null;
        }
        if (Schema::hasColumn('restock_requests', 'category')) {
            $values['category'] = $payload['category'] ?? null;
        }
        if (Schema::hasColumn('restock_requests', 'current_quantity')) {
            $values['current_quantity'] = $payload['current_quantity'] ?? 0;
        }
        if (Schema::hasColumn('restock_requests', 'minimum_stock')) {
            $values['minimum_stock'] = $payload['minimum_stock'] ?? 0;
        }
        if (Schema::hasColumn('restock_requests', 'requested_quantity')) {
            $values['requested_quantity'] = $payload['requested_quantity'];
        }
        if (Schema::hasColumn('restock_requests', 'quantity')) {
            $values['quantity'] = $payload['requested_quantity'];
        }
        if (Schema::hasColumn('restock_requests', 'priority')) {
            $values['priority'] = strtolower($payload['priority'] ?? 'normal');
        }
        if (Schema::hasColumn('restock_requests', 'reason')) {
            $values['reason'] = $payload['reason'];
        }
        if (Schema::hasColumn('restock_requests', 'notes')) {
            $values['notes'] = $payload['notes'] ?? null;
        }

        if ($creating) {
            if (Schema::hasColumn('restock_requests', 'requested_by')) {
                $values['requested_by'] = $this->resolveUserId($payload['user_id'] ?? null, $payload['user_name'] ?? null);
            }
            if (Schema::hasColumn('restock_requests', 'requested_at')) {
                $values['requested_at'] = now();
            }
            if (Schema::hasColumn('restock_requests', 'created_at')) {
                $values['created_at'] = now();
            }
        }

        return $values;
    }

    private function setStatus(int $id, string $status, array $payload, string $action): object
    {
        return DB::transaction(function () use ($id, $status, $payload, $action) {
            $current = DB::table('restock_requests')->where('id', $id)->lockForUpdate()->first();
            abort_if(! $current, 404, 'Restock request not found.');
            abort_if(($current->status ?? '') !== 'Pending', 422, 'Only pending restock requests can be updated.');

            $values = ['status' => $status];
            if (Schema::hasColumn('restock_requests', 'updated_at')) {
                $values['updated_at'] = now();
            }
            if (Schema::hasColumn('restock_requests', 'reviewed_by')) {
                $values['reviewed_by'] = $this->resolveUserId($payload['user_id'] ?? null, $payload['user_name'] ?? null);
            }
            if (Schema::hasColumn('restock_requests', 'reviewed_at')) {
                $values['reviewed_at'] = now();
            }
            if (Schema::hasColumn('restock_requests', 'review_notes')) {
                $values['review_notes'] = $payload['review_notes'] ?? null;
            }

            DB::table('restock_requests')->where('id', $id)->update($values);
            $record = $this->findRequest($id);
            $this->recordAudit($payload['user_id'] ?? null, $payload['user_name'] ?? null, $action, "{$action} restock request {$record->request_no}");

            if (Schema::hasTable('notifications') && in_array($status, ['Approved', 'Rejected'], true) && ! empty($current->requested_by)) {
                $recipient = User::query()->find($current->requested_by);

                if ($recipient) {
                    $recipient->notify(new RestockRequestDecision([
                        'restock_request_id' => (int) $current->id,
                        'request_id' => (string) ($current->request_no ?? $current->id),
                        'material_name' => (string) ($record->material_name ?? $record->inventory_item_name ?? $current->material_name ?? 'Unknown material'),
                        'requested_quantity' => (float) ($current->requested_quantity ?? $current->quantity ?? 0),
                        'status' => $status,
                        'decided_at' => now()->toIso8601String(),
                        'review_notes' => $payload['review_notes'] ?? null,
                    ]));
                }
            }

            return $record;
        });
    }

    private function notifyActiveRestockReviewers(object $record, ?string $requesterName): void
    {
        $requestNo = (string) ($record->request_no ?? $record->id);
        $materialName = (string) ($record->material_name ?? $record->inventory_item_name ?? 'Unknown material');
        $requestedQuantity = (float) ($record->requested_quantity ?? $record->quantity ?? 0);
        $submittedAt = $record->requested_at ?? $record->created_at ?? null;
        $notificationData = [
            'title' => 'New Restock Request',
            'restock_request_id' => (int) $record->id,
            'request_id' => $requestNo,
            'material_name' => $materialName,
            'requested_quantity' => $requestedQuantity,
            'requester_name' => $requesterName,
            'status' => 'Pending',
            'message' => 'A new restock request is awaiting review.',
            'submitted_at' => $submittedAt === null ? null : (string) $submittedAt,
        ];

        foreach ($this->activeRestockReviewers() as $reviewer) {
            $reviewer->notify(new RestockRequestSubmitted($notificationData));
        }
    }

    /** @return Collection<int, User> */
    private function activeRestockReviewers(): Collection
    {
        if (! Schema::hasTable('users')) {
            return new Collection;
        }

        $activeColumn = Schema::hasColumn('users', 'is_active')
            ? 'is_active'
            : (Schema::hasColumn('users', 'active') ? 'active' : null);
        if ($activeColumn === null) {
            return new Collection;
        }

        $reviewerQuery = DB::table('users as users');
        if (Schema::hasColumn('users', 'role_id') && Schema::hasTable('roles') && Schema::hasColumn('roles', 'code')) {
            $reviewerQuery->join('roles', 'roles.id', '=', 'users.role_id')
                ->where('roles.code', 'manager_admin');
        } elseif (Schema::hasColumn('users', 'role')) {
            $reviewerQuery->where('users.role', 'manager_admin');
        } else {
            return new Collection;
        }

        $reviewerIds = $reviewerQuery
            ->where("users.{$activeColumn}", true)
            ->pluck('users.id');

        return User::query()->whereKey($reviewerIds)->get();
    }

    private function applyDeliveredRestock(object $request, array $payload, float $quantity): float
    {
        if (! Schema::hasTable('inventory_items')) {
            return (float) ($request->current_quantity ?? 0);
        }

        $itemId = $this->restockItemId($request);
        abort_if(! $itemId, 422, 'Approved restock request is not linked to an inventory item.');

        $item = DB::table('inventory_items')->where('id', $itemId)->lockForUpdate()->first();
        abort_if(! $item, 404, 'Linked inventory item was not found.');

        $previousBalance = (float) ($item->on_hand ?? 0);
        $updatedBalance = $previousBalance + $quantity;
        $values = ['on_hand' => $updatedBalance];

        if (Schema::hasColumn('inventory_items', 'stock_date')) {
            $values['stock_date'] = now()->toDateString();
        }
        if (Schema::hasColumn('inventory_items', 'updated_at')) {
            $values['updated_at'] = now();
        }

        DB::table('inventory_items')->where('id', $itemId)->update($values);
        $this->recordDeliveredStockIn($itemId, $request, $item, $payload, $quantity, $previousBalance, $updatedBalance);

        return $updatedBalance;
    }

    private function restockItemId(object $request): ?int
    {
        foreach (['item_id', 'inventory_item_id'] as $column) {
            if (isset($request->{$column}) && $request->{$column}) {
                return (int) $request->{$column};
            }
        }

        $material = trim((string) ($request->material_name ?? ''));
        if ($material === '') {
            return null;
        }

        $nameColumn = Schema::hasColumn('inventory_items', 'item_name') ? 'item_name' : 'name';

        return DB::table('inventory_items')
            ->where($nameColumn, $material)
            ->value('id');
    }

    private function recordDeliveredStockIn(int $itemId, object $request, object $item, array $payload, float $quantity, float $previousBalance, float $updatedBalance): void
    {
        $userId = $this->resolveUserId($payload['user_id'] ?? null, $payload['user_name'] ?? null);
        $reference = trim((string) ($payload['delivery_reference'] ?? '')) ?: 'RST-'.($request->request_no ?? $request->id);
        $notes = trim((string) ($payload['delivery_notes'] ?? ''));
        $reason = "Delivered restock request {$request->request_no}; stock increased from {$previousBalance} to {$updatedBalance}.".($notes ? " Notes: {$notes}" : '');

        if (Schema::hasTable('stock_transactions')) {
            $values = [
                'reference_no' => $reference,
                'item_id' => $itemId,
                'txn_type' => 'Stock In',
                'quantity' => $quantity,
                'unit_cost' => $item->unit_cost ?? 0,
                'supplier_name' => $item->supplier ?? null,
                'reason' => $reason,
                'recorded_by' => $userId,
                'txn_at' => now(),
            ];

            DB::table('stock_transactions')->insert($values);

            return;
        }

        if (! Schema::hasTable('inventory_transactions')) {
            return;
        }

        $values = [
            'reference_no' => $reference,
            'inventory_item_id' => $itemId,
            'transaction_type' => 'Stock In',
            'quantity' => $quantity,
            'unit_cost' => $item->unit_cost ?? 0,
            'reason' => $reason,
            'transaction_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ];

        if (Schema::hasColumn('inventory_transactions', 'created_by')) {
            $values['created_by'] = $userId;
        }
        if (Schema::hasColumn('inventory_transactions', 'previous_balance')) {
            $values['previous_balance'] = $previousBalance;
        }
        if (Schema::hasColumn('inventory_transactions', 'updated_balance')) {
            $values['updated_balance'] = $updatedBalance;
        }

        DB::table('inventory_transactions')->insert($values);
    }

    private function findRequest(int $id): object
    {
        $query = DB::table('restock_requests');

        $itemReferenceColumn = Schema::hasColumn('restock_requests', 'item_id')
            ? 'item_id'
            : (Schema::hasColumn('restock_requests', 'inventory_item_id') ? 'inventory_item_id' : null);

        if ($itemReferenceColumn !== null && Schema::hasTable('inventory_items')) {
            $itemName = Schema::hasColumn('inventory_items', 'item_name') ? 'item_name' : 'name';
            $categoryName = Schema::hasTable('inventory_categories') && Schema::hasColumn('inventory_categories', 'label')
                ? 'inventory_categories.label'
                : 'null';

            $query
                ->leftJoin('inventory_items', 'inventory_items.id', '=', "restock_requests.{$itemReferenceColumn}")
                ->when(Schema::hasTable('inventory_categories') && Schema::hasColumn('inventory_items', 'category_id'), function ($query) {
                    $query->leftJoin('inventory_categories', 'inventory_categories.id', '=', 'inventory_items.category_id');
                })
                ->selectRaw("restock_requests.*, inventory_items.$itemName as material_name, inventory_items.on_hand as current_quantity, $categoryName as category");
        }

        return $query->where('restock_requests.id', $id)->first();
    }

    private function recordAudit(?int $userId, ?string $userName, string $action, string $description, bool $required = false): void
    {
        if (! Schema::hasTable('audit_logs')) {
            if ($required) {
                throw new \RuntimeException('Unable to record the required restock delivery audit entry.');
            }

            return;
        }

        $userId = $this->resolveUserId($userId, $userName);
        $values = ['module' => 'Inventory', 'action' => $action];

        if (Schema::hasColumn('audit_logs', 'user_id')) {
            $values['user_id'] = $userId;
        }
        if (Schema::hasColumn('audit_logs', 'user_name')) {
            $values['user_name'] = $userName;
        }
        if (Schema::hasColumn('audit_logs', 'details')) {
            $values['details'] = $description;
        }
        if (Schema::hasColumn('audit_logs', 'description')) {
            $values['description'] = $description;
        }
        if (Schema::hasColumn('audit_logs', 'status')) {
            $values['status'] = 'Completed';
        }
        if (Schema::hasColumn('audit_logs', 'created_at')) {
            $values['created_at'] = now();
        }
        if (Schema::hasColumn('audit_logs', 'updated_at')) {
            $values['updated_at'] = now();
        }
        if (Schema::hasColumn('audit_logs', 'logged_at')) {
            $values['logged_at'] = now();
        }

        try {
            DB::table('audit_logs')->insert($values);
        } catch (\Throwable $exception) {
            if ($required) {
                throw $exception;
            }

            // Audit logging should never block restock request saves.
        }
    }

    private function resolveUserId(?int $userId, ?string $userName): ?int
    {
        if (! Schema::hasTable('users')) {
            return null;
        }

        if ($userId && DB::table('users')->where('id', $userId)->exists()) {
            return $userId;
        }

        if ($userName) {
            $nameColumn = Schema::hasColumn('users', 'full_name') ? 'full_name' : (Schema::hasColumn('users', 'name') ? 'name' : null);
            if ($nameColumn) {
                $matched = DB::table('users')->where($nameColumn, $userName)->value('id');
                if ($matched) {
                    return (int) $matched;
                }
            }
        }

        return DB::table('users')->value('id');
    }
}
