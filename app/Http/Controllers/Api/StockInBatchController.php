<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

class StockInBatchController extends Controller
{
    public function store(Request $request): JsonResponse
    {
        $payload = $request->validate([
            'idempotency_key' => ['required', 'string', 'max:128'],
            'receipt_no' => ['required', 'string', 'max:255'],
            'stock_date' => ['required', 'date'],
            'notes' => ['nullable', 'string'],
            'items' => ['required', 'array', 'min:1', 'max:50'],
            'items.*.inventory_item_id' => ['required', 'integer', 'min:1', 'distinct'],
            'items.*.quantity' => ['required', 'numeric', 'decimal:0,2', 'min:0.01', 'max:9999999999.99'],
            'items.*.unit_cost' => ['required', 'numeric', 'decimal:0,2', 'min:0', 'max:9999999999.99'],
            'items.*.supplier' => ['required', 'string', 'max:255'],
            'items.*.expiry_date' => ['nullable', 'date'],
        ]);

        $canonicalPayload = $this->canonicalPayload($payload);
        $payloadHash = hash('sha256', json_encode($canonicalPayload, JSON_THROW_ON_ERROR));

        try {
            $result = DB::transaction(function () use ($request, $canonicalPayload, $payloadHash): array {
                $existing = DB::table('stock_in_batches')
                    ->where('idempotency_key', $canonicalPayload['idempotency_key'])
                    ->first();

                if ($existing) {
                    return $this->replayResult($existing, $payloadHash);
                }

                $batchId = DB::table('stock_in_batches')->insertGetId([
                    'idempotency_key' => $canonicalPayload['idempotency_key'],
                    'payload_hash' => $payloadHash,
                    'receipt_no' => $canonicalPayload['receipt_no'],
                    'created_by' => $request->user()?->getAuthIdentifier(),
                    'result_json' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $itemIds = collect($canonicalPayload['items'])
                    ->pluck('inventory_item_id')
                    ->sort()
                    ->values();
                $lockedItems = DB::table('inventory_items')
                    ->whereIn('id', $itemIds)
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->get()
                    ->keyBy('id');

                if ($lockedItems->count() !== $itemIds->count()) {
                    throw ValidationException::withMessages([
                        'items' => ['One or more selected inventory items no longer exist.'],
                    ]);
                }

                $activeColumn = Schema::hasColumn('inventory_items', 'is_active') ? 'is_active' : 'active';
                $itemsForResponse = [];
                $now = now();

                foreach ($canonicalPayload['items'] as $line) {
                    $itemId = $line['inventory_item_id'];
                    $item = $lockedItems->get($itemId);

                    if (! $item || ! (bool) ($item->{$activeColumn} ?? false)) {
                        throw ValidationException::withMessages([
                            'items' => ["Inventory item {$itemId} is unavailable."],
                        ]);
                    }

                    if (($item->expiry_date ?? null) === null && $line['expiry_date'] !== null) {
                        throw ValidationException::withMessages([
                            'items' => [
                                'This inventory item has no expiration date; an expiration date cannot be submitted for Stock-In.',
                            ],
                        ]);
                    }
                }

                foreach ($canonicalPayload['items'] as $line) {
                    $itemId = $line['inventory_item_id'];
                    $item = $lockedItems->get($itemId);

                    $previousBalance = (float) $item->on_hand;
                    $updatedBalance = $previousBalance + (float) $line['quantity'];
                    $itemNameColumn = Schema::hasColumn('inventory_items', 'item_name') ? 'item_name' : 'name';
                    $itemCodeColumn = Schema::hasColumn('inventory_items', 'material_id') ? 'material_id' : 'item_code';
                    $supplier = $line['supplier'];
                    $expiryDate = $line['expiry_date'] ?? $item->expiry_date;

                    $updates = [
                        'on_hand' => $updatedBalance,
                        'unit_cost' => $line['unit_cost'],
                        'stock_date' => $canonicalPayload['stock_date'],
                        'expiry_date' => $expiryDate,
                        'updated_at' => $now,
                    ];

                    if (Schema::hasColumn('inventory_items', 'supplier')) {
                        $updates['supplier'] = $supplier;
                    }

                    DB::table('inventory_items')->where('id', $itemId)->update($updates);

                    $transactionReference = "STIN-B{$batchId}-I{$itemId}";
                    $reason = trim($canonicalPayload['notes'] ?? '');
                    $reason = $reason !== '' ? $reason : "Received from {$supplier}.";
                    $this->insertStockHistory(
                        $itemId,
                        $transactionReference,
                        $canonicalPayload['receipt_no'],
                        $line,
                        $supplier,
                        $reason,
                        $request->user()?->getAuthIdentifier(),
                        $canonicalPayload['stock_date'],
                        $now,
                    );
                    $this->recordAudit(
                        $request->user()?->getAuthIdentifier(),
                        (string) ($request->user()?->name ?? ''),
                        "Recorded stock-in {$line['quantity']} {$item->unit} for {$item->{$itemNameColumn}} in batch {$canonicalPayload['receipt_no']}",
                        $now,
                    );

                    $category = $item->category ?? null;
                    if ($category === null && isset($item->category_id) && Schema::hasTable('inventory_categories')) {
                        $categoryNameColumn = Schema::hasColumn('inventory_categories', 'label') ? 'label' : 'name';
                        $category = DB::table('inventory_categories')->where('id', $item->category_id)->value($categoryNameColumn);
                    }
                    $savedItem = array_merge((array) $item, [
                        'id' => $itemId,
                        'code' => $item->{$itemCodeColumn},
                        'name' => $item->{$itemNameColumn},
                        'category' => $category ?? '',
                        'active' => true,
                        'on_hand' => $updatedBalance,
                        'unit_cost' => $line['unit_cost'],
                        'stock_date' => $canonicalPayload['stock_date'],
                        'expiry_date' => $expiryDate,
                        'supplier' => $supplier,
                    ]);
                    $itemsForResponse[] = [
                        'inventory_item' => $savedItem,
                        'quantity' => (float) $line['quantity'],
                        'unit' => $item->unit,
                        'unit_cost' => (float) $line['unit_cost'],
                        'supplier' => $supplier,
                        'reference_no' => $transactionReference,
                        'receipt_no' => $canonicalPayload['receipt_no'],
                        'reason' => $reason,
                        'stock_date' => $canonicalPayload['stock_date'],
                        'previous_balance' => $previousBalance,
                        'updated_balance' => $updatedBalance,
                    ];
                }

                $result = [
                    'batch_id' => $batchId,
                    'receipt_no' => $canonicalPayload['receipt_no'],
                    'stock_date' => $canonicalPayload['stock_date'],
                    'items' => $itemsForResponse,
                ];

                DB::table('stock_in_batches')->where('id', $batchId)->update([
                    'result_json' => json_encode($result, JSON_THROW_ON_ERROR),
                    'updated_at' => $now,
                ]);

                return $result;
            }, 3);
        } catch (QueryException $exception) {
            if (! $this->isUniqueConstraintViolation($exception)) {
                throw $exception;
            }

            $existing = DB::table('stock_in_batches')
                ->where('idempotency_key', $canonicalPayload['idempotency_key'])
                ->first();

            if (! $existing) {
                throw $exception;
            }

            $result = $this->replayResult($existing, $payloadHash);
        }

        return response()->json($result);
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    private function canonicalPayload(array $payload): array
    {
        $items = [];
        foreach ($payload['items'] as $item) {
            $expiryDate = $item['expiry_date'] ?? null;
            $items[] = [
                'inventory_item_id' => (int) $item['inventory_item_id'],
                'quantity' => number_format((float) $item['quantity'], 2, '.', ''),
                'unit_cost' => number_format((float) $item['unit_cost'], 2, '.', ''),
                'supplier' => trim($item['supplier']),
                'expiry_date' => $expiryDate ? date('Y-m-d', strtotime($expiryDate)) : null,
            ];
        }

        usort($items, fn (array $left, array $right): int => $left['inventory_item_id'] <=> $right['inventory_item_id']);

        return [
            'idempotency_key' => trim($payload['idempotency_key']),
            'receipt_no' => trim($payload['receipt_no']),
            'stock_date' => date('Y-m-d', strtotime($payload['stock_date'])),
            'notes' => $payload['notes'] ?? null,
            'items' => $items,
        ];
    }

    private function insertStockHistory(
        int $itemId,
        string $transactionReference,
        string $receiptNo,
        array $line,
        string $supplier,
        string $reason,
        ?int $userId,
        string $stockDate,
        mixed $now,
    ): void {
        if (Schema::hasTable('stock_transactions')) {
            $values = [
                'reference_no' => $transactionReference,
                'item_id' => $itemId,
                'txn_type' => 'Stock In',
                'quantity' => $line['quantity'],
                'unit_cost' => $line['unit_cost'],
                'supplier_name' => $supplier,
                'reason' => $reason,
                'recorded_by' => $userId,
                'txn_at' => $stockDate,
            ];

            if (Schema::hasColumn('stock_transactions', 'receipt_no')) {
                $values['receipt_no'] = $receiptNo;
            }
            if (Schema::hasColumn('stock_transactions', 'created_at')) {
                $values['created_at'] = $now;
            }
            if (Schema::hasColumn('stock_transactions', 'updated_at')) {
                $values['updated_at'] = $now;
            }

            DB::table('stock_transactions')->insert($values);

            return;
        }

        if (! Schema::hasTable('inventory_transactions')) {
            throw ValidationException::withMessages([
                'items' => ['Stock history storage is unavailable.'],
            ]);
        }

        $values = [
            'reference_no' => $transactionReference,
            'inventory_item_id' => $itemId,
            'transaction_type' => 'Stock In',
            'quantity' => $line['quantity'],
            'unit_cost' => $line['unit_cost'],
            'reason' => "{$reason} Supplier: {$supplier}. Receipt: {$receiptNo}.",
            'transaction_at' => $stockDate,
            'created_at' => $now,
            'updated_at' => $now,
        ];

        if (Schema::hasColumn('inventory_transactions', 'created_by')) {
            $values['created_by'] = $userId;
        }
        if (Schema::hasColumn('inventory_transactions', 'receipt_no')) {
            $values['receipt_no'] = $receiptNo;
        }

        DB::table('inventory_transactions')->insert($values);
    }

    /** @return array<string, mixed> */
    private function replayResult(object $batch, string $payloadHash): array
    {
        if (! hash_equals((string) $batch->payload_hash, $payloadHash)) {
            abort(409, 'This idempotency key was already used for a different Stock-In batch.');
        }

        if (! $batch->result_json) {
            abort(409, 'The saved Stock-In batch result is unavailable.');
        }

        return is_array($batch->result_json)
            ? $batch->result_json
            : json_decode($batch->result_json, true, 512, JSON_THROW_ON_ERROR);
    }

    private function isUniqueConstraintViolation(QueryException $exception): bool
    {
        return in_array((string) ($exception->errorInfo[0] ?? $exception->getCode()), ['23000', '23505'], true);
    }

    private function recordAudit(?int $userId, string $userName, string $description, mixed $now): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $values = [
            'module' => 'Inventory',
            'action' => 'Updated',
        ];

        if (Schema::hasColumn('audit_logs', 'user_id')) {
            $values['user_id'] = $userId;
        }
        if (Schema::hasColumn('audit_logs', 'user_name')) {
            $values['user_name'] = $userName;
        }
        if (Schema::hasColumn('audit_logs', 'description')) {
            $values['description'] = $description;
        }
        if (Schema::hasColumn('audit_logs', 'details')) {
            $values['details'] = $description;
        }
        if (Schema::hasColumn('audit_logs', 'status')) {
            $values['status'] = 'Completed';
        }
        if (Schema::hasColumn('audit_logs', 'logged_at')) {
            $values['logged_at'] = $now;
        }
        if (Schema::hasColumn('audit_logs', 'created_at')) {
            $values['created_at'] = $now;
        }
        if (Schema::hasColumn('audit_logs', 'updated_at')) {
            $values['updated_at'] = $now;
        }

        try {
            DB::table('audit_logs')->insert($values);
        } catch (\Throwable) {
        }
    }
}
