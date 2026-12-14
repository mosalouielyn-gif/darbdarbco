<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\RequestSchemaMetadata;
use App\Services\PayrollDemoApprovalPolicy;
use App\Services\PayrollSettlementService;
use App\Services\PerHarvestPricingCalculator;
use Brick\Math\BigDecimal;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AppDataController extends Controller
{
    private ?RequestSchemaMetadata $requestSchemaMetadata = null;

    public function __invoke(Request $request): JsonResponse
    {
        $role = (string) $request->attributes->get('authenticated_role', '');
        $requestedRole = (string) $request->query('role', '');

        abort_if($role === '', 403, 'The authenticated role could not be verified.');
        abort_if($requestedRole !== '' && $requestedRole !== $role, 403, 'Requested application data is outside your assigned role.');

        $this->requestSchemaMetadata = RequestSchemaMetadata::forRequest($request);

        try {
            return $this->buildResponseForRole($role, app(PayrollDemoApprovalPolicy::class));
        } finally {
            $this->requestSchemaMetadata = null;
        }
    }

    private function buildResponseForRole(string $role, PayrollDemoApprovalPolicy $demoApprovalPolicy): JsonResponse
    {
        $payload = $this->emptyPayload();

        switch ($role) {
            case 'production_clerk':
                $schemaMetadata = [
                    'tables' => [],
                    'columns' => [],
                ];

                $payload['beneficiaries'] = $this->beneficiaries($schemaMetadata);
                $payload['harvesters'] = $this->activeHarvesterMasterRecords($schemaMetadata);
                $payload['harvestRecords'] = $this->harvestRecords($schemaMetadata, includeHarvesterId: true);
                $payload['productionRecords'] = $this->productionRecords($schemaMetadata);
                break;

            case 'inventory_bookkeeper':
                $payload['beneficiaries'] = $this->beneficiaries();
                $payload['harvestRecords'] = $this->harvestRecords();
                $payload['productionRecords'] = $this->productionRecords();
                $payload['inventoryItems'] = $this->inventoryItems();
                $payload['stockTransactions'] = $this->stockTransactions();
                $payload['salesReceipts'] = $this->salesReceipts();
                $payload['borrowedMaterials'] = $this->borrowedMaterials();
                $payload['creditTransactions'] = $this->creditTransactions();
                $payload['restockRequests'] = $this->restockRequests();
                break;

            case 'payroll_personnel':
                $payload['beneficiaries'] = $this->beneficiaries();
                $payload['productionRecords'] = $this->productionRecords();
                $payload['creditTransactions'] = $this->creditTransactions(forPayroll: true);
                $payload['payrollSlips'] = $this->payrollSlips();
                break;

            case 'finance_officer':
                $payload['payrollSlips'] = $this->payrollSlips(includeDrafts: false);
                $payload['auditLogs'] = $this->auditLogs();
                break;

            case 'manager_admin':
                $payload['darbcoCapstoneDemoApprovalEnabled'] = $demoApprovalPolicy->isAuthorizedForCurrentConnection();
                $payload['beneficiaries'] = $this->beneficiaries();
                $payload['harvesters'] = $this->harvesters();
                $payload['inventoryItems'] = $this->inventoryItems();
                $payload['productionRecords'] = $this->productionRecords();
                $payload['restockRequests'] = $this->restockRequests();
                $payload['payrollSlips'] = $this->payrollSlips();
                $payload['auditLogs'] = $this->auditLogs();
                $payload['users'] = $this->users();
                $payload['rolePermissions'] = $this->rolePermissions();
                break;

            default:
                $payload = [
                    'beneficiaries' => $this->beneficiaries(),
                    'harvestRecords' => $this->harvestRecords(),
                    'productionRecords' => $this->productionRecords(),
                    'dailyBoxes' => $this->dailyBoxes(),
                    'inventoryItems' => $this->inventoryItems(),
                    'stockTransactions' => $this->stockTransactions(),
                    'borrowedMaterials' => $this->borrowedMaterials(),
                    'creditTransactions' => $this->creditTransactions(),
                    'restockRequests' => $this->restockRequests(),
                    'payrollSlips' => $this->payrollSlips(),
                    'auditLogs' => $this->auditLogs(),
                    'users' => $this->users(),
                    'harvesters' => $this->harvesters(),
                    'rolePermissions' => $this->rolePermissions(),
                ];
                break;
        }

        return response()->json($payload);
    }

    private function schemaMetadata(): RequestSchemaMetadata
    {
        return $this->requestSchemaMetadata ?? throw new \LogicException('Request schema metadata has not been initialized.');
    }

    private function emptyPayload(): array
    {
        return [
            'beneficiaries' => [],
            'harvestRecords' => [],
            'productionRecords' => [],
            'dailyBoxes' => [],
            'inventoryItems' => [],
            'stockTransactions' => [],
            'salesReceipts' => [],
            'borrowedMaterials' => [],
            'creditTransactions' => [],
            'restockRequests' => [],
            'payrollSlips' => [],
            'auditLogs' => [],
            'users' => [],
            'harvesters' => [],
            'rolePermissions' => [],
            'darbcoCapstoneDemoApprovalEnabled' => false,
        ];
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function productionClerkHasTable(string $table, ?array &$schemaMetadata = null): bool
    {
        if ($schemaMetadata === null) {
            return $this->schemaMetadata()->hasTable($table);
        }

        $cacheKey = $this->productionClerkSchemaCacheKey($table);

        if (! array_key_exists($cacheKey, $schemaMetadata['tables'])) {
            $schemaMetadata['tables'][$cacheKey] = $this->schemaMetadata()->hasTable($table);
        }

        return $schemaMetadata['tables'][$cacheKey];
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function productionClerkHasColumn(string $table, string $column, ?array &$schemaMetadata = null): bool
    {
        if ($schemaMetadata === null) {
            return $this->schemaMetadata()->hasColumn($table, $column);
        }

        $tableCacheKey = $this->productionClerkSchemaCacheKey($table);

        if (! array_key_exists($tableCacheKey, $schemaMetadata['columns'])) {
            $columns = array_map('strtolower', $this->schemaMetadata()->getColumnListing($table));
            $schemaMetadata['columns'][$tableCacheKey] = array_fill_keys($columns, true);
        }

        return isset($schemaMetadata['columns'][$tableCacheKey][strtolower($column)]);
    }

    private function productionClerkSchemaCacheKey(string $table): string
    {
        return spl_object_id(DB::connection()).':'.strtolower($table);
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function harvestRecords(?array &$schemaMetadata = null, bool $includeHarvesterId = false): array
    {
        if (! $this->productionClerkHasTable('harvest_records', $schemaMetadata)) {
            return [];
        }

        $columns = [
            'id',
            'harvest_date',
            'beneficiary_id',
            'beneficiary_name',
            'harvester_name',
            'buligs_11_weeks',
            'buligs_12_weeks',
            'buligs_13_weeks',
            'buligs_14_weeks',
            'total_buligs',
            'created_by',
            'created_at',
            'updated_at',
        ];

        if ($includeHarvesterId) {
            $columns[] = $this->productionClerkHasColumn('harvest_records', 'harvester_id', $schemaMetadata)
                ? 'harvester_id'
                : DB::raw('null as harvester_id');
        }

        return DB::table('harvest_records')
            ->select($columns)
            ->orderByDesc('harvest_date')
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->all();
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function activeHarvesterMasterRecords(?array &$schemaMetadata = null): array
    {
        if (! $this->productionClerkHasTable('harvesters', $schemaMetadata)) {
            return [];
        }

        return DB::table('harvesters')
            ->selectRaw('id, code, full_name as name, first_name, middle_name, last_name, is_active as active')
            ->where('is_active', true)
            ->orderBy('full_name')
            ->orderBy('id')
            ->get()
            ->all();
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function beneficiaries(?array &$schemaMetadata = null): array
    {
        if (! $this->productionClerkHasTable('beneficiaries', $schemaMetadata)) {
            return [];
        }

        $nameColumn = $this->productionClerkHasColumn('beneficiaries', 'full_name', $schemaMetadata) ? 'full_name' : 'name';
        $codeColumn = $this->productionClerkHasColumn('beneficiaries', 'code', $schemaMetadata) ? 'code' : 'beneficiary_code';
        $columns = [
            'id',
            DB::raw("$codeColumn as code"),
            DB::raw("$nameColumn as name"),
        ];

        foreach (['first_name', 'middle_name', 'last_name'] as $column) {
            $columns[] = $this->productionClerkHasColumn('beneficiaries', $column, $schemaMetadata)
                ? $column
                : DB::raw("null as $column");
        }

        if ($this->productionClerkHasColumn('beneficiaries', 'created_at', $schemaMetadata)) {
            $columns[] = 'created_at';
        } else {
            $columns[] = DB::raw('null as created_at');
        }

        if ($this->productionClerkHasColumn('beneficiaries', 'updated_at', $schemaMetadata)) {
            $columns[] = 'updated_at';
        } else {
            $columns[] = DB::raw('null as updated_at');
        }

        if ($this->productionClerkHasColumn('beneficiaries', 'is_active', $schemaMetadata)) {
            $columns[] = DB::raw('is_active as active');
        } elseif ($this->productionClerkHasColumn('beneficiaries', 'active', $schemaMetadata)) {
            $columns[] = 'active';
        } else {
            $columns[] = DB::raw('1 as active');
        }

        $contactColumn = $this->beneficiaryContactColumn($schemaMetadata);
        if ($contactColumn) {
            $columns[] = DB::raw("$contactColumn as contact_number");
        }
        if ($this->productionClerkHasColumn('beneficiaries', 'address', $schemaMetadata)) {
            $columns[] = 'address';
        }

        return DB::table('beneficiaries')
            ->select($columns)
            ->orderBy($nameColumn)
            ->limit(200)
            ->get()
            ->all();
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function productionRecords(?array &$schemaMetadata = null): array
    {
        if ($this->productionClerkHasTable('production_records', $schemaMetadata)) {
            $records = DB::table('production_records')
                ->leftJoin('beneficiaries', 'beneficiaries.id', '=', 'production_records.beneficiary_id')
                ->selectRaw("'production_records' as source_table, production_records.id, production_records.record_no, production_records.beneficiary_id, production_records.harvest_date, production_records.packing_date, beneficiaries.full_name as beneficiary_name, production_records.harvester_name, production_records.buligs_11w, production_records.buligs_12w, production_records.buligs_13w, production_records.buligs_14w, production_records.buligs_total, production_records.class_a_big_hands, production_records.class_a_small_hands, production_records.class_a_cps, production_records.class_b_big_hands, production_records.class_b_small_hands, production_records.class_b_cps, production_records.special_total")
                ->orderByDesc('production_records.packing_date')
                ->limit(100)
                ->get()
                ->all();

            if (count($records) > 0) {
                return $records;
            }
        }

        if (! $this->productionClerkHasTable('production_box_records', $schemaMetadata)) {
            return [];
        }

        return DB::table('production_box_records')
            ->selectRaw("'production_box_records' as source_table, id, record_no, beneficiary_id, beneficiary_name, production_date as harvest_date, production_date as packing_date, class_a_big_hands, class_a_small_hands, class_a_cps, class_b_big_hands, class_b_small_hands, class_b_cps, special_product as special_total")
            ->orderByDesc('production_date')
            ->limit(100)
            ->get()
            ->all();
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function beneficiaryContactColumn(?array &$schemaMetadata = null): ?string
    {
        if (! $this->productionClerkHasTable('beneficiaries', $schemaMetadata)) {
            return null;
        }

        foreach (['contact_number', 'contact_no', 'contact', 'phone', 'mobile_number'] as $column) {
            if ($this->productionClerkHasColumn('beneficiaries', $column, $schemaMetadata)) {
                return $column;
            }
        }

        return null;
    }

    private function beneficiaryContactSelect(): string
    {
        $column = $this->beneficiaryContactColumn();

        return $column ? "beneficiaries.$column" : 'null';
    }

    private function dailyBoxes(): array
    {
        if (! $this->schemaMetadata()->hasTable('daily_boxes')) {
            return [];
        }

        return DB::table('daily_boxes')
            ->orderByDesc('packing_date')
            ->limit(60)
            ->get()
            ->all();
    }

    private function inventoryItems(): array
    {
        if (! $this->schemaMetadata()->hasTable('inventory_items')) {
            return [];
        }

        if ($this->schemaMetadata()->hasColumn('inventory_items', 'item_name')) {
            $minimumStockSelect = $this->schemaMetadata()->hasColumn('inventory_items', 'minimum_stock')
                ? 'inventory_items.minimum_stock'
                : '0 as minimum_stock';

            return DB::table('inventory_items')
                ->leftJoin('inventory_categories', 'inventory_categories.id', '=', 'inventory_items.category_id')
                ->selectRaw("inventory_items.id, inventory_items.material_id as code, inventory_items.item_name as name, inventory_categories.label as category, inventory_items.unit, inventory_items.on_hand, $minimumStockSelect, inventory_items.unit_cost, inventory_items.supplier, inventory_items.expiry_date, inventory_items.stock_date, inventory_items.is_active as active, inventory_items.created_at, inventory_items.updated_at")
                ->orderBy('inventory_items.item_name')
                ->limit(200)
                ->get()
                ->all();
        }

        $columns = [
            'id',
            DB::raw('item_code as code'),
            'name',
            'category',
            'unit',
            'on_hand',
            'unit_cost',
            'expiry_date',
            'stock_date',
            'active',
            'created_at',
            'updated_at',
        ];

        if ($this->schemaMetadata()->hasColumn('inventory_items', 'minimum_stock')) {
            $columns[] = 'minimum_stock';
        }

        if ($this->schemaMetadata()->hasColumn('inventory_items', 'supplier')) {
            $columns[] = 'supplier';
        }

        return DB::table('inventory_items')
            ->select($columns)
            ->orderBy('name')
            ->limit(200)
            ->get()
            ->all();
    }

    private function stockTransactions(): array
    {
        if ($this->schemaMetadata()->hasTable('stock_transactions')) {
            $itemNameColumn = $this->schemaMetadata()->hasColumn('inventory_items', 'item_name') ? 'item_name' : 'name';
            $beneficiaryNameColumn = $this->schemaMetadata()->hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
            $categorySelect = 'null';
            $receiptNumberSelect = $this->schemaMetadata()->hasColumn('stock_transactions', 'receipt_no')
                ? 'stock_transactions.receipt_no'
                : 'null';

            if ($this->schemaMetadata()->hasTable('inventory_categories') && $this->schemaMetadata()->hasColumn('inventory_items', 'category_id')) {
                $categorySelect = 'inventory_categories.label';
            } elseif ($this->schemaMetadata()->hasColumn('inventory_items', 'category')) {
                $categorySelect = 'inventory_items.category';
            }

            $beneficiarySelect = $this->schemaMetadata()->hasColumn('stock_transactions', 'beneficiary_name')
                ? "coalesce(stock_transactions.beneficiary_name, beneficiaries.{$beneficiaryNameColumn})"
                : "beneficiaries.{$beneficiaryNameColumn}";

            return DB::table('stock_transactions')
                ->leftJoin('inventory_items', 'inventory_items.id', '=', 'stock_transactions.item_id')
                ->leftJoin('beneficiaries', 'beneficiaries.id', '=', 'stock_transactions.beneficiary_id')
                ->when($this->schemaMetadata()->hasTable('inventory_categories') && $this->schemaMetadata()->hasColumn('inventory_items', 'category_id'), function ($query) {
                    $query->leftJoin('inventory_categories', 'inventory_categories.id', '=', 'inventory_items.category_id');
                })
                ->selectRaw("stock_transactions.id, stock_transactions.reference_no, $receiptNumberSelect as receipt_no, stock_transactions.txn_type as type, inventory_items.$itemNameColumn as material, stock_transactions.quantity, stock_transactions.unit_cost, inventory_items.unit, stock_transactions.reason, $beneficiarySelect as beneficiary_name, $categorySelect as category, stock_transactions.txn_at")
                ->orderByDesc('stock_transactions.txn_at')
                ->limit(150)
                ->get()
                ->all();
        }

        if (! $this->schemaMetadata()->hasTable('inventory_transactions')) {
            return [];
        }

        return DB::table('inventory_transactions')
            ->leftJoin('inventory_items', 'inventory_items.id', '=', 'inventory_transactions.inventory_item_id')
            ->selectRaw('inventory_transactions.id, inventory_transactions.reference_no, inventory_transactions.transaction_type as type, inventory_transactions.quantity, inventory_transactions.unit_cost, inventory_transactions.beneficiary_name, inventory_transactions.reason, inventory_transactions.transaction_at, inventory_items.name as material, inventory_items.category, inventory_items.unit')
            ->orderByDesc('inventory_transactions.transaction_at')
            ->limit(150)
            ->get()
            ->all();
    }

    private function salesReceipts(): array
    {
        if (! $this->schemaMetadata()->hasTable('sales_receipts') || ! $this->schemaMetadata()->hasTable('sales_receipt_items')) {
            return [];
        }

        $userName = $this->schemaMetadata()->hasColumn('users', 'full_name') ? 'users.full_name' : 'users.name';
        $beneficiaryCode = $this->schemaMetadata()->hasColumn('beneficiaries', 'code') ? 'beneficiaries.code' : 'beneficiaries.beneficiary_code';
        $receipts = DB::table('sales_receipts')
            ->leftJoin('users', 'users.id', '=', 'sales_receipts.created_by')
            ->leftJoin('beneficiaries', 'beneficiaries.id', '=', 'sales_receipts.beneficiary_id')
            ->selectRaw("sales_receipts.*, $userName as processed_by, $beneficiaryCode as beneficiary_code")
            ->orderByDesc('sales_receipts.transaction_at')
            ->orderByDesc('sales_receipts.id')
            ->limit(150)
            ->get();

        if ($receipts->isEmpty()) {
            return [];
        }

        $items = DB::table('sales_receipt_items')
            ->whereIn('sales_receipt_id', $receipts->pluck('id'))
            ->orderBy('id')
            ->get()
            ->groupBy('sales_receipt_id');

        foreach ($receipts as $receipt) {
            $receipt->payment_method = (float) $receipt->credit_amount > 0 ? 'Beneficiary Credit' : 'Cash';
            $receipt->items = ($items[$receipt->id] ?? collect())->values()->all();
        }

        return $receipts->all();
    }

    private function restockRequests(): array
    {
        if (! $this->schemaMetadata()->hasTable('restock_requests')) {
            return [];
        }

        $query = DB::table('restock_requests')->select('restock_requests.*');

        if ($this->schemaMetadata()->hasTable('users')) {
            $userNameColumn = $this->schemaMetadata()->hasColumn('users', 'full_name') ? 'full_name' : 'name';

            if ($this->schemaMetadata()->hasColumn('restock_requests', 'requested_by')) {
                $query
                    ->leftJoin('users as requested_user', 'requested_user.id', '=', 'restock_requests.requested_by')
                    ->addSelect(DB::raw("requested_user.$userNameColumn as requested_by_name"));
            }

            if ($this->schemaMetadata()->hasColumn('restock_requests', 'reviewed_by')) {
                $query
                    ->leftJoin('users as reviewed_user', 'reviewed_user.id', '=', 'restock_requests.reviewed_by')
                    ->addSelect(DB::raw("reviewed_user.$userNameColumn as reviewed_by_name"));
            }
        }

        if ($this->schemaMetadata()->hasTable('inventory_items')) {
            $itemForeignKey = $this->schemaMetadata()->hasColumn('restock_requests', 'item_id')
                ? 'item_id'
                : ($this->schemaMetadata()->hasColumn('restock_requests', 'inventory_item_id') ? 'inventory_item_id' : null);
            $itemNameColumn = $this->schemaMetadata()->hasColumn('inventory_items', 'item_name')
                ? 'item_name'
                : ($this->schemaMetadata()->hasColumn('inventory_items', 'name') ? 'name' : null);

            if ($itemForeignKey) {
                $query->leftJoin('inventory_items as restock_item', 'restock_item.id', '=', "restock_requests.$itemForeignKey");

                if ($itemNameColumn) {
                    $query->addSelect(DB::raw("restock_item.$itemNameColumn as inventory_item_name"));
                }

                if ($this->schemaMetadata()->hasColumn('inventory_items', 'on_hand')) {
                    $query->addSelect(DB::raw('restock_item.on_hand as inventory_current_quantity'));
                }

                if ($this->schemaMetadata()->hasTable('inventory_categories') && $this->schemaMetadata()->hasColumn('inventory_items', 'category_id') && $this->schemaMetadata()->hasColumn('inventory_categories', 'label')) {
                    $query
                        ->leftJoin('inventory_categories as restock_category', 'restock_category.id', '=', 'restock_item.category_id')
                        ->addSelect(DB::raw('restock_category.label as inventory_category'));
                }
            }
        }

        $orderColumn = $this->schemaMetadata()->hasColumn('restock_requests', 'requested_at')
            ? 'requested_at'
            : ($this->schemaMetadata()->hasColumn('restock_requests', 'created_at') ? 'created_at' : 'id');

        return $this->attachRestockDeliveryDetails($query->orderByDesc("restock_requests.$orderColumn")->get()->all());
    }

    private function attachRestockDeliveryDetails(array $requests): array
    {
        $requestNumbers = [];
        foreach ($requests as $request) {
            $request->quantity_received = $request->quantity_received ?? null;
            $request->delivery_reference = $request->delivery_reference ?? null;
            $request->delivery_notes = $request->delivery_notes ?? null;
            $request->delivery_at = $request->delivery_at ?? null;

            if (($request->status ?? null) === 'Completed') {
                $requestNumber = (string) ($request->request_no ?? $request->id ?? '');
                if ($requestNumber !== '') {
                    $requestNumbers[] = $requestNumber;
                }
            }
        }

        $requestNumbers = array_values(array_unique($requestNumbers));
        if ($requestNumbers === []) {
            return $requests;
        }

        $table = $this->schemaMetadata()->hasTable('stock_transactions') ? 'stock_transactions' : ($this->schemaMetadata()->hasTable('inventory_transactions') ? 'inventory_transactions' : null);
        if (! $table || ! $this->schemaMetadata()->hasColumn($table, 'reason') || ! $this->schemaMetadata()->hasColumn($table, 'reference_no') || ! $this->schemaMetadata()->hasColumn($table, 'quantity')) {
            return $requests;
        }

        $typeColumn = $this->schemaMetadata()->hasColumn($table, 'txn_type') ? 'txn_type' : ($this->schemaMetadata()->hasColumn($table, 'transaction_type') ? 'transaction_type' : null);
        $dateColumn = $this->schemaMetadata()->hasColumn($table, 'txn_at') ? 'txn_at' : ($this->schemaMetadata()->hasColumn($table, 'transaction_at') ? 'transaction_at' : null);
        $transactionsQuery = DB::table($table)
            ->select(['reference_no', 'quantity', 'reason'])
            ->when($dateColumn, fn ($query) => $query->addSelect($dateColumn.' as delivery_at'))
            ->where(function ($query) use ($requestNumbers) {
                foreach ($requestNumbers as $requestNumber) {
                    $query->orWhere('reason', 'like', "Delivered restock request {$requestNumber};%");
                }
            });

        if ($typeColumn) {
            $transactionsQuery->where($typeColumn, 'Stock In');
        }

        $transactionsByRequest = [];
        foreach ($transactionsQuery->get() as $transaction) {
            foreach ($requestNumbers as $requestNumber) {
                $prefix = "Delivered restock request {$requestNumber};";
                if (str_starts_with((string) $transaction->reason, $prefix)) {
                    $transactionsByRequest[$requestNumber] = $transaction;
                    break;
                }
            }
        }

        foreach ($requests as $request) {
            $requestNumber = (string) ($request->request_no ?? $request->id ?? '');
            $transaction = $transactionsByRequest[$requestNumber] ?? null;
            if (! $transaction) {
                continue;
            }

            $request->quantity_received ??= $transaction->quantity;
            $request->delivery_reference = $request->delivery_reference ?: $transaction->reference_no;
            $request->delivery_at ??= $transaction->delivery_at ?? null;

            $reasonText = (string) ($transaction->reason ?? '');
            $notesMarker = ' Notes: ';
            $notesPosition = strpos($reasonText, $notesMarker);
            if (! $request->delivery_notes && $notesPosition !== false) {
                $request->delivery_notes = substr($reasonText, $notesPosition + strlen($notesMarker));
            }
        }

        return $requests;
    }

    private function borrowedMaterials(): array
    {
        if (! $this->schemaMetadata()->hasTable('borrowed_materials')) {
            return [];
        }

        $nameColumn = $this->schemaMetadata()->hasColumn('inventory_items', 'item_name') ? 'item_name' : 'name';
        $codeColumn = $this->schemaMetadata()->hasColumn('inventory_items', 'material_id') ? 'material_id' : 'item_code';

        return DB::table('borrowed_materials')
            ->leftJoin('inventory_items', 'inventory_items.id', '=', 'borrowed_materials.inventory_item_id')
            ->selectRaw("borrowed_materials.*, inventory_items.$codeColumn as material_code, inventory_items.$nameColumn as material_name")
            ->orderByDesc('borrowed_materials.created_at')
            ->limit(150)
            ->get()
            ->all();
    }

    private function creditTransactions(bool $forPayroll = false): array
    {
        if (! $this->schemaMetadata()->hasTable('credit_transactions')) {
            return [];
        }

        $query = DB::table('credit_transactions')
            ->orderByDesc('credit_date')
            ->orderByDesc('id');

        if ($forPayroll && $this->schemaMetadata()->hasTable('credit_deductions')) {
            $query->where(function (Builder $query): void {
                $query->where('remaining_balance', '>', 0)
                    ->orWhereExists(function (Builder $deductions): void {
                        $deductions->selectRaw('1')
                            ->from('credit_deductions')
                            ->whereColumn('credit_deductions.credit_transaction_id', 'credit_transactions.id');
                    });
            });
        } else {
            $query->limit(200);
        }

        $credits = $query->get()->all();

        if (! $this->schemaMetadata()->hasTable('credit_deductions')) {
            return $credits;
        }

        $deductions = DB::table('credit_deductions')
            ->whereIn('credit_transaction_id', collect($credits)->pluck('id')->all())
            ->orderBy('id')
            ->get()
            ->groupBy('credit_transaction_id');

        foreach ($credits as $credit) {
            $credit->deductions = ($deductions[$credit->id] ?? collect())->values()->all();
        }

        return $credits;
    }

    private function payrollSlips(bool $includeDrafts = true): array
    {
        if (! $this->schemaMetadata()->hasTable('payroll_slips')) {
            return [];
        }

        $joinedBeneficiaryName = $this->schemaMetadata()->hasColumn('beneficiaries', 'full_name') ? 'beneficiaries.full_name' : 'beneficiaries.name';
        $beneficiaryName = $this->schemaMetadata()->hasColumn('payroll_slips', 'beneficiary_name')
            ? "COALESCE(NULLIF(payroll_slips.beneficiary_name, ''), $joinedBeneficiaryName)"
            : $joinedBeneficiaryName;
        $userNameColumn = $this->schemaMetadata()->hasColumn('users', 'full_name') ? 'full_name' : 'name';
        $preparedName = "prepared_user.$userNameColumn";
        $validatedName = "validated_user.$userNameColumn";
        $approvedName = "approved_user.$userNameColumn";
        $returnedName = 'null';
        $beneficiaryCode = $this->schemaMetadata()->hasColumn('payroll_slips', 'beneficiary_code')
            ? 'payroll_slips.beneficiary_code'
            : ($this->schemaMetadata()->hasColumn('beneficiaries', 'code') ? 'beneficiaries.code' : 'beneficiaries.beneficiary_code');
        $beneficiaryContact = $this->schemaMetadata()->hasColumn('payroll_slips', 'beneficiary_contact_number')
            ? 'payroll_slips.beneficiary_contact_number'
            : $this->beneficiaryContactSelect();
        $beneficiaryAddress = $this->schemaMetadata()->hasColumn('payroll_slips', 'beneficiary_address')
            ? 'payroll_slips.beneficiary_address'
            : ($this->schemaMetadata()->hasColumn('beneficiaries', 'address') ? 'beneficiaries.address' : 'null');

        $query = DB::table('payroll_slips')
            ->leftJoin('beneficiaries', 'beneficiaries.id', '=', 'payroll_slips.beneficiary_id')
            ->leftJoin('users as prepared_user', 'prepared_user.id', '=', 'payroll_slips.prepared_by')
            ->leftJoin('users as validated_user', 'validated_user.id', '=', 'payroll_slips.validated_by')
            ->leftJoin('users as approved_user', 'approved_user.id', '=', 'payroll_slips.approved_by');

        if (! $includeDrafts) {
            $query->where('payroll_slips.validation_status', '<>', 'Draft');
        }

        if ($this->schemaMetadata()->hasColumn('payroll_slips', 'returned_by')) {
            $query->leftJoin('users as returned_user', 'returned_user.id', '=', 'payroll_slips.returned_by');
            $returnedName = "returned_user.$userNameColumn";
        }

        $slips = $query
            ->selectRaw("payroll_slips.*, $beneficiaryName as beneficiary_name, $beneficiaryCode as beneficiary_code, $beneficiaryContact as beneficiary_contact_number, $beneficiaryAddress as beneficiary_address, $preparedName as prepared_by_name, $validatedName as validated_by_name, $approvedName as approved_by_name, $returnedName as returned_by_name")
            ->orderByDesc('payroll_slips.id')
            ->limit(100)
            ->get()
            ->all();

        $calculationOnlySlipNumbers = $this->calculationOnlyPayrollSlipNumbers();

        $payrollDatesBySlipNo = [];
        $auditLogSchema = $this->schemaMetadata();
        if ($auditLogSchema->hasTable('audit_logs')
            && $auditLogSchema->hasColumn('audit_logs', 'module')
            && $auditLogSchema->hasColumn('audit_logs', 'action')
            && $auditLogSchema->hasColumn('audit_logs', 'details')
            && $auditLogSchema->hasColumn('audit_logs', 'created_at')) {
            $createdPayrollDetails = array_map(
                static fn (object $slip): string => "Created payroll slip {$slip->slip_no}",
                $slips,
            );
            if ($createdPayrollDetails !== []) {
                $creationAudits = DB::table('audit_logs')
                    ->where('module', 'Payroll')
                    ->where('action', 'Created')
                    ->whereIn('details', $createdPayrollDetails)
                    ->orderBy('id')
                    ->get(['details', 'created_at']);

                foreach ($creationAudits as $creationAudit) {
                    $prefix = 'Created payroll slip ';
                    $slipNo = str_starts_with((string) $creationAudit->details, $prefix)
                        ? substr((string) $creationAudit->details, strlen($prefix))
                        : '';
                    if ($slipNo !== '') {
                        $payrollDatesBySlipNo[$slipNo] ??= $creationAudit->created_at;
                    }
                }
            }
        }

        foreach ($slips as $slip) {
            $slip->payroll_date = $slip->created_at ?? $payrollDatesBySlipNo[$slip->slip_no] ?? null;
            $slip->calculation_approval_only = in_array((string) $slip->slip_no, $calculationOnlySlipNumbers, true);
            $sources = $this->schemaMetadata()->hasTable('payroll_slip_production_sources')
                ? DB::table('payroll_slip_production_sources')
                    ->where('payroll_slip_id', $slip->id)
                    ->orderBy('source_table')
                    ->orderBy('source_record_id')
                    ->get(['source_table', 'source_record_id'])
                    ->map(static fn (object $source): array => [
                        'source_table' => (string) $source->source_table,
                        'id' => (int) $source->source_record_id,
                    ])
                    ->all()
                : [];

            if ($sources === []) {
                if (! empty($slip->production_record_id)) {
                    $sources[] = ['source_table' => 'production_records', 'id' => (int) $slip->production_record_id];
                } elseif (! empty($slip->production_box_record_id)) {
                    $sources[] = ['source_table' => 'production_box_records', 'id' => (int) $slip->production_box_record_id];
                }
            }

            $slip->production_sources = $sources;
            $pricingSources = $this->payrollPricingSnapshots((int) $slip->id);
            $slip->pricing_sources = $pricingSources;
            $slip->production_reconciliation = $this->payrollProductionReconciliation($slip, $sources, $pricingSources);
        }

        if (! $this->schemaMetadata()->hasTable('payroll_deductions')) {
            return $slips;
        }

        $deductions = DB::table('payroll_deductions')
            ->whereIn('payroll_slip_id', collect($slips)->pluck('id')->all())
            ->orderBy('id')
            ->get()
            ->groupBy('payroll_slip_id');

        foreach ($slips as $slip) {
            $slip->deductions = ($deductions[$slip->id] ?? collect())->values()->all();
        }

        return $slips;
    }

    /** @return array<int, string> */
    private function calculationOnlyPayrollSlipNumbers(): array
    {
        $schema = $this->schemaMetadata();
        if (! $schema->hasTable('audit_logs')
            || ! $schema->hasColumn('audit_logs', 'module')
            || ! $schema->hasColumn('audit_logs', 'action')) {
            return [];
        }

        $detailsColumn = $schema->hasColumn('audit_logs', 'details')
            ? 'details'
            : ($schema->hasColumn('audit_logs', 'description') ? 'description' : null);
        if ($detailsColumn === null) {
            return [];
        }

        return DB::table('audit_logs')
            ->where('module', 'Payroll')
            ->where('action', 'Approved')
            ->where($detailsColumn, 'like', '%approved for negative-net calculation review only%')
            ->pluck($detailsColumn)
            ->filter(static fn (mixed $details): bool => is_string($details))
            ->flatMap(static function (string $details): array {
                if (preg_match('/Payroll slip (.+?) was approved for negative-net calculation review only(?:[.;]|$)/', $details, $matches) !== 1) {
                    return [];
                }

                return [$matches[1]];
            })
            ->unique()
            ->values()
            ->all();
    }

    /**
     * @param  array<int, array{source_table: string, id: int}>  $sources
     * @return array{status: string, message: string, source_quantities: array<string, int>, source_records: array<int, array<string, mixed>>, financial: array<string, mixed>, errors: array<int, string>}
     */
    private function payrollProductionReconciliation(object $slip, array $sources, array $pricingSources = []): array
    {
        $quantities = [
            'class_a_big_hands' => 0,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 0,
            'class_a_boxes' => 0,
            'class_b_boxes' => 0,
            'special_boxes' => 0,
        ];
        $sourceRecords = [];
        $errors = [];
        $seen = [];
        $period = $this->payrollProductionPeriodRange((string) ($slip->payroll_period ?? ''));

        if ($sources === []) {
            $errors[] = 'No traceable production source references are recorded for this payroll slip.';
        }
        if ($period === null) {
            $errors[] = 'The payroll period is not valid for source verification.';
        }

        foreach ($sources as $source) {
            $table = $source['source_table'];
            $sourceId = $source['id'];
            $key = $table.':'.$sourceId;
            if (isset($seen[$key])) {
                $errors[] = 'A production source reference is duplicated.';

                continue;
            }
            $seen[$key] = true;

            if (! in_array($table, ['production_records', 'production_box_records'], true)
                || ! $this->schemaMetadata()->hasTable($table)
                || ! $this->schemaMetadata()->hasColumn($table, 'beneficiary_id')) {
                $errors[] = 'A referenced production source table is unavailable.';

                continue;
            }

            $record = DB::table($table)->where('id', $sourceId)->first();
            if (! $record) {
                $errors[] = "Production source {$table} #{$sourceId} is missing.";

                continue;
            }

            $productionDate = $table === 'production_records'
                ? ($record->harvest_date ?? $record->packing_date ?? null)
                : ($record->production_date ?? null);
            $productionDate = $productionDate === null ? '' : substr((string) $productionDate, 0, 10);
            $categories = [
                'class_a_big_hands' => $this->payrollProductionQuantity($table, $record, ['class_a_big_hands', 'class_a_big']),
                'class_a_small_hands' => $this->payrollProductionQuantity($table, $record, ['class_a_small_hands', 'class_a_small']),
                'class_a_cps' => $this->payrollProductionQuantity($table, $record, ['class_a_cps', 'class_a_cp']),
                'class_b_big_hands' => $this->payrollProductionQuantity($table, $record, ['class_b_big_hands', 'class_b_big']),
                'class_b_small_hands' => $this->payrollProductionQuantity($table, $record, ['class_b_small_hands', 'class_b_small']),
                'class_b_cps' => $this->payrollProductionQuantity($table, $record, ['class_b_cps', 'class_b_cp']),
            ];
            $classA = $categories['class_a_big_hands'] + $categories['class_a_small_hands'] + $categories['class_a_cps'];
            $classB = $categories['class_b_big_hands'] + $categories['class_b_small_hands'] + $categories['class_b_cps'];
            $special = $this->payrollProductionQuantity($table, $record, ['special_total', 'special_product']);
            $recordErrors = [];

            if ((int) $record->beneficiary_id !== (int) $slip->beneficiary_id) {
                $recordErrors[] = 'Beneficiary ID does not match the payroll slip.';
            }
            if ($period === null || $productionDate === '' || $productionDate < $period['start'] || $productionDate > $period['end']) {
                $recordErrors[] = 'Production date is outside the payroll period or unavailable.';
            }

            $quantities['class_a_boxes'] += $classA;
            $quantities['class_b_boxes'] += $classB;
            $quantities['special_boxes'] += $special;
            foreach ($categories as $category => $quantity) {
                $quantities[$category] += $quantity;
            }
            $sourceRecords[] = [
                'source_table' => $table,
                'id' => $sourceId,
                'record_no' => $record->record_no ?? null,
                'beneficiary_id' => (int) $record->beneficiary_id,
                'production_date' => $productionDate ?: null,
                'class_a_boxes' => $classA,
                'class_b_boxes' => $classB,
                ...$categories,
                'special_boxes' => $special,
                'matched' => $recordErrors === [],
                'errors' => $recordErrors,
            ];
            array_push($errors, ...$recordErrors);
        }

        if ($period !== null && $this->payrollProductionSourceKeys($slip->beneficiary_id, $period) !== $this->payrollSourceKeys($sources)) {
            $errors[] = 'The payroll slip is missing one or more production source references for this beneficiary and period.';
        }

        $savedSpecial = $slip->special_boxes ?? $slip->special_product_boxes ?? 0;
        if ($quantities['class_a_boxes'] !== (int) ($slip->class_a_boxes ?? 0)
            || $quantities['class_b_boxes'] !== (int) ($slip->class_b_boxes ?? 0)
            || $quantities['special_boxes'] !== (int) $savedSpecial) {
            $errors[] = 'Production source quantities do not match the payroll slip quantities.';
        }

        if (! empty($slip->pricing_calculation_rule_id)) {
            return $this->payrollUsdSnapshotReconciliation($slip, $sourceRecords, $pricingSources, $quantities, $errors);
        }

        $financialErrors = [];
        $categoryRateColumns = [
            'class_a_big_hands', 'class_a_small_hands', 'class_a_cps',
            'class_b_big_hands', 'class_b_small_hands', 'class_b_cps',
        ];
        $hasSevenRates = collect($categoryRateColumns)->every(fn (string $category): bool => $this->schemaMetadata()->hasColumn('payroll_slips', "{$category}_price")
                && $slip->{"{$category}_price"} !== null
        );
        $categorySubtotals = [];
        if ($hasSevenRates) {
            $grossCents = 0;
            foreach ($categoryRateColumns as $category) {
                $subtotalCents = $quantities[$category] * $this->payrollMoneyToCents($slip->{"{$category}_price"});
                $categorySubtotals[$category] = $this->payrollCentsToMoney($subtotalCents);
                $grossCents += $subtotalCents;
            }
            $grossCents += $quantities['special_boxes'] * $this->payrollMoneyToCents($slip->special_price ?? 0);
            $categorySubtotals['special_product'] = $this->payrollCentsToMoney(
                $quantities['special_boxes'] * $this->payrollMoneyToCents($slip->special_price ?? 0),
            );
        } else {
            $legacyRateError = 'This legacy payroll has no saved category-specific rates and requires explicit correction before Finance validation.';
            $errors[] = $legacyRateError;
            $financialErrors[] = $legacyRateError;
            $grossCents = ($quantities['class_a_boxes'] * $this->payrollMoneyToCents($slip->class_a_price ?? 0))
                + ($quantities['class_b_boxes'] * $this->payrollMoneyToCents($slip->class_b_price ?? 0))
                + ($quantities['special_boxes'] * $this->payrollMoneyToCents($slip->special_price ?? 0));
        }
        if ($grossCents !== $this->payrollMoneyToCents($slip->gross_amount ?? $slip->gross_income ?? 0)) {
            $financialErrors[] = 'Source quantities and saved classification rates do not match saved gross income.';
        }

        $creditTransactions = [];
        $creditCents = 0;
        $beneficiaryCodeColumn = $this->schemaMetadata()->hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $beneficiaryCode = DB::table('beneficiaries')
            ->where('id', $slip->beneficiary_id)
            ->value($beneficiaryCodeColumn);
        if (is_string($beneficiaryCode) && trim($beneficiaryCode) !== '' && $this->schemaMetadata()->hasTable('credit_transactions')) {
            $creditTransactions = DB::table('credit_transactions')
                ->where('beneficiary_account_id', trim($beneficiaryCode))
                ->where('remaining_balance', '>', 0)
                ->orderBy('id')
                ->get(['id', 'credit_no', 'credit_date', 'material_name', 'quantity', 'unit', 'unit_cost', 'remaining_balance', 'status'])
                ->map(static fn (object $credit): array => [
                    'id' => (int) $credit->id,
                    'credit_no' => (string) ($credit->credit_no ?? $credit->id),
                    'credit_date' => $credit->credit_date,
                    'material_name' => (string) ($credit->material_name ?? 'Material credit'),
                    'quantity' => (float) ($credit->quantity ?? 0),
                    'unit' => (string) ($credit->unit ?? ''),
                    'unit_cost' => (float) ($credit->unit_cost ?? 0),
                    'remaining_balance' => (float) ($credit->remaining_balance ?? 0),
                    'status' => (string) ($credit->status ?? 'Pending'),
                ])
                ->all();
            $creditCents = array_sum(array_map(fn (array $credit): int => $this->payrollMoneyToCents($credit['remaining_balance']), $creditTransactions));
        }

        $savedCreditCents = $this->payrollMoneyToCents($slip->credit_deduction ?? $slip->material_deduction ?? 0);
        if ($creditCents !== $savedCreditCents
            || ($this->schemaMetadata()->hasColumn('payroll_slips', 'material_deduction') && $creditCents !== $this->payrollMoneyToCents($slip->material_deduction ?? 0))) {
            $financialErrors[] = 'The full outstanding material credit balance does not match the saved payroll deduction.';
        }

        $otherDeductionsCents = $this->payrollMoneyToCents($slip->other_deductions ?? 0);
        if ($this->schemaMetadata()->hasTable('payroll_deductions')) {
            $deductionItems = DB::table('payroll_deductions')->where('payroll_slip_id', $slip->id)->get(['amount']);
            if ($deductionItems->isNotEmpty()) {
                $itemTotalCents = $deductionItems->sum(fn (object $item): int => $this->payrollMoneyToCents($item->amount));
                if ($itemTotalCents !== $otherDeductionsCents) {
                    $financialErrors[] = 'Itemized other deductions do not match the saved other deduction total.';
                }
                $otherDeductionsCents = $itemTotalCents;
            }
        }

        $totalDeductionsCents = $creditCents
            + $this->payrollMoneyToCents($slip->previous_balance ?? 0)
            + $this->payrollMoneyToCents($slip->labor_cost ?? 0)
            + $otherDeductionsCents;
        $netCents = $grossCents - $totalDeductionsCents;
        if ($totalDeductionsCents !== $this->payrollMoneyToCents($slip->total_deductions ?? 0)) {
            $financialErrors[] = 'Saved total deductions do not match the deduction breakdown.';
        }
        if ($netCents !== $this->payrollMoneyToCents($slip->net_amount ?? $slip->net_income ?? 0)) {
            $financialErrors[] = 'Saved net income does not equal independently calculated gross income less deductions.';
        }
        array_push($errors, ...$financialErrors);

        return [
            'status' => $errors === [] ? 'matched' : 'mismatch',
            'message' => $errors === [] ? 'Production sources match the payroll beneficiary, period, and quantities.' : implode(' ', array_unique($errors)),
            'source_quantities' => $quantities,
            'source_records' => $sourceRecords,
            'financial' => [
                'status' => $financialErrors === [] ? 'matched' : 'mismatch',
                'message' => $financialErrors === [] ? 'Financial amounts reconcile with current source and credit records.' : implode(' ', array_unique($financialErrors)),
                'calculated_gross_amount' => $this->payrollCentsToMoney($grossCents),
                'pricing_mode' => $hasSevenRates ? 'seven_rate' : 'legacy_three_rate',
                'category_subtotals' => $categorySubtotals,
                'outstanding_credit_balance' => $this->payrollCentsToMoney($creditCents),
                'calculated_total_deductions' => $this->payrollCentsToMoney($totalDeductionsCents),
                'calculated_net_amount' => $this->payrollCentsToMoney($netCents),
                'credit_transactions' => $creditTransactions,
                'errors' => $financialErrors,
            ],
            'errors' => array_values(array_unique($errors)),
        ];
    }

    /** @return array<int, object> */
    private function payrollPricingSnapshots(int $payrollSlipId): array
    {
        foreach (['payroll_slip_production_sources', 'payroll_source_pricing_snapshots', 'payroll_box_rate_versions'] as $table) {
            if (! $this->schemaMetadata()->hasTable($table)) {
                return [];
            }
        }

        $allocationIds = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlipId)
            ->pluck('id');
        if ($allocationIds->isEmpty()) {
            return [];
        }

        $latestRevisions = DB::table('payroll_source_pricing_snapshots')
            ->select('payroll_slip_production_source_id')
            ->selectRaw('MAX(revision_number) AS revision_number')
            ->whereIn('payroll_slip_production_source_id', $allocationIds->all())
            ->groupBy('payroll_slip_production_source_id');

        return DB::table('payroll_slip_production_sources as allocations')
            ->joinSub($latestRevisions, 'latest', function ($join): void {
                $join->on('latest.payroll_slip_production_source_id', '=', 'allocations.id');
            })
            ->join('payroll_source_pricing_snapshots as snapshots', function ($join): void {
                $join->on('snapshots.payroll_slip_production_source_id', '=', 'allocations.id')
                    ->on('snapshots.revision_number', '=', 'latest.revision_number');
            })
            ->join('payroll_box_rate_versions as versions', 'versions.id', '=', 'snapshots.payroll_box_rate_version_id')
            ->where('allocations.payroll_slip_id', $payrollSlipId)
            ->orderBy('allocations.source_table')
            ->orderBy('allocations.source_record_id')
            ->get([
                'allocations.source_table',
                'allocations.source_record_id',
                'snapshots.*',
                'versions.version_id',
                'versions.effective_date',
                'versions.usd_to_php_rate',
                'versions.class_a_big_hands_usd_price',
                'versions.class_a_small_hands_usd_price',
                'versions.class_a_cps_usd_price',
                'versions.class_b_big_hands_usd_price',
                'versions.class_b_small_hands_usd_price',
                'versions.class_b_cps_usd_price',
                'versions.special_usd_price',
            ])
            ->all();
    }

    /**
     * Reconcile Manager-priced payrolls solely from their saved source snapshots.
     *
     * @param  array<int, array<string, mixed>>  $sourceRecords
     * @param  array<int, object>  $pricingSources
     * @param  array<string, int>  $quantities
     * @param  array<int, string>  $sourceErrors
     * @return array<string, mixed>
     */
    private function payrollUsdSnapshotReconciliation(
        object $slip,
        array $sourceRecords,
        array $pricingSources,
        array $quantities,
        array $sourceErrors,
    ): array {
        $errors = $sourceErrors;
        $financialErrors = [];
        $snapshotsBySource = [];
        foreach ($pricingSources as $snapshot) {
            $key = (string) $snapshot->source_table.':'.(int) $snapshot->source_record_id;
            if (isset($snapshotsBySource[$key])) {
                $financialErrors[] = 'A production source has more than one latest pricing snapshot.';
            }
            $snapshotsBySource[$key] = $snapshot;
        }

        $categoryFields = [
            'class_a_big_hands' => ['class_a_big_hands', 'class_a_big_hands_usd_price_snapshot', 'class_a_big_hands_php_unit_rate_snapshot', 'class_a_big_hands_php_earnings', 'class_a_big_hands_usd_price'],
            'class_a_small_hands' => ['class_a_small_hands', 'class_a_small_hands_usd_price_snapshot', 'class_a_small_hands_php_unit_rate_snapshot', 'class_a_small_hands_php_earnings', 'class_a_small_hands_usd_price'],
            'class_a_cps' => ['class_a_cps', 'class_a_cps_usd_price_snapshot', 'class_a_cps_php_unit_rate_snapshot', 'class_a_cps_php_earnings', 'class_a_cps_usd_price'],
            'class_b_big_hands' => ['class_b_big_hands', 'class_b_big_hands_usd_price_snapshot', 'class_b_big_hands_php_unit_rate_snapshot', 'class_b_big_hands_php_earnings', 'class_b_big_hands_usd_price'],
            'class_b_small_hands' => ['class_b_small_hands', 'class_b_small_hands_usd_price_snapshot', 'class_b_small_hands_php_unit_rate_snapshot', 'class_b_small_hands_php_earnings', 'class_b_small_hands_usd_price'],
            'class_b_cps' => ['class_b_cps', 'class_b_cps_usd_price_snapshot', 'class_b_cps_php_unit_rate_snapshot', 'class_b_cps_php_earnings', 'class_b_cps_usd_price'],
            'special_product' => ['special_product', 'special_usd_price_snapshot', 'special_php_unit_rate_snapshot', 'special_php_earnings', 'special_usd_price'],
        ];
        $sourceGrossAmounts = [];
        $categorySubtotals = array_fill_keys(array_keys($categoryFields), BigDecimal::zero());
        $usdPricesByCategory = [];
        $liveSourcesByKey = [];
        foreach ($sourceRecords as $index => $source) {
            $key = (string) ($source['source_table'] ?? '').':'.(int) ($source['id'] ?? 0);
            $liveSourcesByKey[$key] = $index;
            $snapshot = $snapshotsBySource[$key] ?? null;
            if ($snapshot === null) {
                $message = 'This Manager-priced payroll source is missing its immutable pricing snapshot.';
                $financialErrors[] = $message;
                $sourceRecords[$index]['matched'] = false;
                $sourceRecords[$index]['errors'][] = $message;

                continue;
            }

            $sourceDate = (string) ($source['production_date'] ?? '');
            if ($sourceDate !== (string) $snapshot->source_production_date) {
                $message = 'Production date does not match the saved pricing snapshot.';
                $financialErrors[] = $message;
                $sourceRecords[$index]['matched'] = false;
                $sourceRecords[$index]['errors'][] = $message;
            }

            $prices = [];
            $snapshotQuantities = [];
            $displayCategories = [];
            foreach ($categoryFields as $category => [$liveField, $usdField, $unitField, $earningsField, $versionField]) {
                $quantityField = $category === 'special_product' ? 'special_quantity' : $liveField.'_quantity';
                $liveQuantity = $category === 'special_product' ? (int) ($source['special_boxes'] ?? 0) : (int) ($source[$liveField] ?? 0);
                $quantity = (int) $snapshot->{$quantityField};
                $usdPrice = (string) $snapshot->{$usdField};
                $unitRate = (string) $snapshot->{$unitField};
                $earnings = (string) $snapshot->{$earningsField};
                $snapshotQuantities[$category] = $quantity;
                $prices[$category] = $usdPrice;
                $usdPricesByCategory[$category] = BigDecimal::of($usdPricesByCategory[$category] ?? '0')->plus($usdPrice);
                $displayCategories[$category] = [
                    'quantity' => $quantity,
                    'usd_price' => $usdPrice,
                    'php_unit_rate_exact' => $unitRate,
                    'php_earnings_exact' => $earnings,
                ];

                if ($quantity !== $liveQuantity) {
                    $message = 'A saved pricing quantity does not match its production source.';
                    $financialErrors[] = $message;
                    $sourceRecords[$index]['matched'] = false;
                    $sourceRecords[$index]['errors'][] = $message;
                }
                if (! $this->payrollExactDecimalsMatch($snapshot->{$versionField}, $usdPrice)) {
                    $financialErrors[] = 'A saved USD price does not match its referenced immutable Box Rate Version.';
                }
                $categorySubtotals[$category] = $categorySubtotals[$category]->plus($earnings);
            }

            if (! $this->payrollExactDecimalsMatch($snapshot->usd_to_php_rate, (string) $snapshot->usd_to_php_rate_snapshot)
                || (string) $snapshot->version_id === ''
                || (string) $snapshot->effective_date === '') {
                $financialErrors[] = 'A pricing snapshot has missing or inconsistent Box Rate Version provenance.';
            }

            try {
                $calculation = app(PerHarvestPricingCalculator::class)->calculate(
                    (string) $snapshot->usd_to_php_rate_snapshot,
                    $prices,
                    $snapshotQuantities,
                );
                foreach ($categoryFields as $category => [, $usdField, $unitField, $earningsField]) {
                    if (! $this->payrollExactDecimalsMatch($calculation['categories'][$category]['php_unit_rate_exact'], (string) $snapshot->{$unitField})
                        || ! $this->payrollExactDecimalsMatch($calculation['categories'][$category]['php_earnings_exact'], (string) $snapshot->{$earningsField})) {
                        $financialErrors[] = 'A saved category rate or earnings value does not reconcile to the source snapshot.';
                    }
                }
                if (! $this->payrollExactDecimalsMatch($calculation['source_gross_php_exact'], (string) $snapshot->source_gross_php)) {
                    $financialErrors[] = 'A saved production source gross does not reconcile to its exact category earnings.';
                }
                $sourceGrossAmounts[] = $calculation['source_gross_php_exact'];
            } catch (\Throwable) {
                $financialErrors[] = 'A saved source pricing snapshot cannot be recalculated within the exact-decimal contract.';
            }

            $sourceRecords[$index]['pricing'] = [
                'rate_version_id' => (string) $snapshot->version_id,
                'rate_effective_date' => (string) $snapshot->effective_date,
                'usd_to_php_rate' => (string) $snapshot->usd_to_php_rate_snapshot,
                'categories' => $displayCategories,
                'source_gross_php_exact' => (string) $snapshot->source_gross_php,
            ];
        }

        foreach ($snapshotsBySource as $key => $_snapshot) {
            if (! isset($liveSourcesByKey[$key])) {
                $financialErrors[] = 'A saved pricing snapshot references a source outside this payroll slip.';
            }
        }

        $creditTransactions = [];
        $creditAmounts = [];
        $isCalculationApprovalOnly = (bool) ($slip->calculation_approval_only ?? false);
        $remainingOutstandingCreditBalance = null;
        $beneficiaryCodeColumn = $this->schemaMetadata()->hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $beneficiaryCode = DB::table('beneficiaries')->where('id', $slip->beneficiary_id)->value($beneficiaryCodeColumn);
        $isApproved = (string) ($slip->approval_status ?? '') === 'Approved';
        $hasPayrollCreditHistory = $this->schemaMetadata()->hasTable('credit_deductions')
            && $this->schemaMetadata()->hasColumn('credit_deductions', 'payroll_slip_id');

        if ($isApproved && $isCalculationApprovalOnly) {
            $creditAmounts = [(string) ($slip->credit_deduction ?? $slip->material_deduction ?? '0.00')];
            if (is_string($beneficiaryCode)
                && trim($beneficiaryCode) !== ''
                && $this->schemaMetadata()->hasTable('credit_transactions')) {
                $remainingCredits = DB::table('credit_transactions')
                    ->where('beneficiary_account_id', trim($beneficiaryCode))
                    ->where('remaining_balance', '>', 0)
                    ->orderBy('id')
                    ->pluck('remaining_balance')
                    ->all();
                $remainingOutstandingCreditBalance = app(PayrollSettlementService::class)
                    ->sumMoneyAmounts($remainingCredits, 'Outstanding material credit balance');
            }
        } elseif ($isApproved && $hasPayrollCreditHistory && $this->schemaMetadata()->hasTable('credit_transactions')) {
            $creditRows = DB::table('credit_deductions as deductions')
                ->join('credit_transactions as credits', 'credits.id', '=', 'deductions.credit_transaction_id')
                ->where('deductions.payroll_slip_id', $slip->id)
                ->orderBy('credits.id')
                ->get([
                    'credits.id',
                    'credits.credit_no',
                    'credits.credit_date',
                    'credits.material_name',
                    'credits.quantity',
                    'credits.unit',
                    'credits.unit_cost',
                    'credits.remaining_balance',
                    'credits.status',
                    'deductions.amount as payroll_deduction_amount',
                ]);
            $creditAmounts = $creditRows->pluck('payroll_deduction_amount')->all();
            $creditTransactions = $creditRows->map(static fn (object $credit): array => [
                'id' => (int) $credit->id,
                'credit_no' => (string) ($credit->credit_no ?? $credit->id),
                'credit_date' => $credit->credit_date,
                'material_name' => (string) ($credit->material_name ?? 'Material credit'),
                'quantity' => (float) ($credit->quantity ?? 0),
                'unit' => (string) ($credit->unit ?? ''),
                'unit_cost' => (float) ($credit->unit_cost ?? 0),
                'remaining_balance' => (float) ($credit->remaining_balance ?? 0),
                'payroll_deduction_amount' => (string) $credit->payroll_deduction_amount,
                'status' => (string) ($credit->status ?? 'Pending'),
            ])->all();
        } elseif ($isApproved && ! $hasPayrollCreditHistory) {
            $financialErrors[] = 'Posted material credit deductions cannot be linked to this approved payroll in the current schema.';
        } elseif (is_string($beneficiaryCode) && trim($beneficiaryCode) !== '' && $this->schemaMetadata()->hasTable('credit_transactions')) {
            $creditRows = DB::table('credit_transactions')
                ->where('beneficiary_account_id', trim($beneficiaryCode))
                ->where('remaining_balance', '>', 0)
                ->orderBy('id')
                ->get(['id', 'credit_no', 'credit_date', 'material_name', 'quantity', 'unit', 'unit_cost', 'remaining_balance', 'status']);
            $creditAmounts = $creditRows->pluck('remaining_balance')->all();
            $creditTransactions = $creditRows->map(static fn (object $credit): array => [
                'id' => (int) $credit->id,
                'credit_no' => (string) ($credit->credit_no ?? $credit->id),
                'credit_date' => $credit->credit_date,
                'material_name' => (string) ($credit->material_name ?? 'Material credit'),
                'quantity' => (float) ($credit->quantity ?? 0),
                'unit' => (string) ($credit->unit ?? ''),
                'unit_cost' => (float) ($credit->unit_cost ?? 0),
                'remaining_balance' => (float) ($credit->remaining_balance ?? 0),
                'status' => (string) ($credit->status ?? 'Pending'),
            ])->all();
        }

        $deductionRows = $this->schemaMetadata()->hasTable('payroll_deductions')
            ? DB::table('payroll_deductions')->where('payroll_slip_id', $slip->id)->pluck('amount')->all()
            : [];
        $otherDeductions = $deductionRows !== [] ? $deductionRows : [(string) ($slip->other_deductions ?? '0.00')];
        try {
            if ($sourceGrossAmounts === []) {
                throw new \InvalidArgumentException('No source pricing snapshots are available for settlement reconciliation.');
            }
            $settlement = app(PayrollSettlementService::class)->settle(
                $sourceGrossAmounts,
                app(PayrollSettlementService::class)->sumMoneyAmounts($creditAmounts, 'Material credit deduction'),
                (string) ($slip->previous_balance ?? '0.00'),
                (string) ($slip->labor_cost ?? '0.00'),
                app(PayrollSettlementService::class)->sumMoneyAmounts($otherDeductions, 'Other deductions'),
            );
            foreach ([
                'pricing_calculation_rule_id' => $settlement['calculation_rule_id'],
                'exact_gross_php' => $settlement['exact_gross_php'],
                'gross_rounding_adjustment_php' => $settlement['gross_rounding_adjustment_php'],
                'gross_amount' => $settlement['gross_php'],
                'gross_income' => $settlement['gross_php'],
                'credit_deduction' => $settlement['credit_deduction_php'],
                'material_deduction' => $settlement['credit_deduction_php'],
                'total_deductions' => $settlement['total_deductions_php'],
                'net_amount' => $settlement['net_php'],
                'net_income' => $settlement['net_php'],
            ] as $field => $expected) {
                $matches = $field === 'pricing_calculation_rule_id'
                    ? (string) ($slip->{$field} ?? '') === (string) $expected
                    : $this->payrollExactDecimalsMatch($slip->{$field} ?? null, $expected);

                if ($this->schemaMetadata()->hasColumn('payroll_slips', $field) && ! $matches) {
                    $financialErrors[] = "Saved payroll field {$field} does not reconcile with source snapshots and deductions.";
                    break;
                }
            }
        } catch (\Throwable $exception) {
            $financialErrors[] = $exception->getMessage();
            $settlement = null;
        }

        array_push($errors, ...$financialErrors);
        $formattedCategorySubtotals = [];
        foreach ($categorySubtotals as $category => $amount) {
            $formattedCategorySubtotals[$category] = $amount->toScale(14)->toString();
        }

        return [
            'status' => $errors === [] ? 'matched' : 'mismatch',
            'message' => $errors === [] ? 'Production source snapshots and saved payroll totals reconcile.' : implode(' ', array_unique($errors)),
            'source_quantities' => $quantities,
            'source_records' => $sourceRecords,
            'financial' => [
                'status' => $financialErrors === [] ? 'matched' : 'mismatch',
                'message' => $financialErrors === []
                    ? ($isCalculationApprovalOnly
                        ? 'Saved payroll calculation reconciles. Manager approval is for calculation review only; no financial settlement was recorded.'
                        : 'Saved per-harvest pricing snapshots reconcile with payroll deductions and totals.')
                    : implode(' ', array_unique($financialErrors)),
                'calculated_gross_amount' => $settlement['gross_php'] ?? null,
                'exact_gross_php' => $settlement['exact_gross_php'] ?? null,
                'gross_rounding_adjustment_php' => $settlement['gross_rounding_adjustment_php'] ?? null,
                'outstanding_credit_balance' => $settlement['credit_deduction_php'] ?? null,
                'remaining_outstanding_credit_balance' => $remainingOutstandingCreditBalance,
                'financial_settlement_status' => $isCalculationApprovalOnly ? 'not_settled' : ($isApproved ? 'settled' : 'pending'),
                'calculation_approval_only' => $isCalculationApprovalOnly,
                'calculated_total_deductions' => $settlement['total_deductions_php'] ?? null,
                'calculated_net_amount' => $settlement['net_php'] ?? null,
                'pricing_mode' => 'manager_usd',
                'calculation_rule_id' => $settlement['calculation_rule_id'] ?? $slip->pricing_calculation_rule_id,
                'category_subtotals' => $formattedCategorySubtotals,
                'credit_transactions' => $creditTransactions,
                'errors' => array_values(array_unique($financialErrors)),
            ],
            'errors' => array_values(array_unique($errors)),
        ];
    }

    private function payrollExactDecimalsMatch(mixed $left, mixed $right): bool
    {
        if ((! is_string($left) && ! is_int($left)) || (! is_string($right) && ! is_int($right))) {
            return false;
        }

        try {
            return BigDecimal::of((string) $left)->isEqualTo((string) $right);
        } catch (\Throwable) {
            return false;
        }
    }

    private function payrollMoneyToCents(mixed $amount): int
    {
        return (int) round((float) ($amount ?? 0) * 100);
    }

    private function payrollCentsToMoney(int $cents): string
    {
        return number_format($cents / 100, 2, '.', '');
    }

    /** @param array<int, string> $candidateColumns */
    private function payrollProductionQuantity(string $table, object $record, array $candidateColumns): int
    {
        foreach ($candidateColumns as $column) {
            if ($this->schemaMetadata()->hasColumn($table, $column)) {
                return max(0, (int) ($record->{$column} ?? 0));
            }
        }

        return 0;
    }

    /** @return array{start: string, end: string}|null */
    private function payrollProductionPeriodRange(string $period): ?array
    {
        if (! preg_match('/^([A-Za-z]+)\s+(\d{1,2})-(\d{1,2}),\s*(\d{4})$/', trim($period), $matches)) {
            return null;
        }

        $month = date_parse("{$matches[1]} 1 {$matches[4]}");
        $year = (int) $matches[4];
        $monthNumber = (int) ($month['month'] ?? 0);
        $startDay = (int) $matches[2];
        $endDay = (int) $matches[3];
        if (($month['error_count'] ?? 0) > 0
            || $monthNumber < 1 || $monthNumber > 12
            || ! checkdate($monthNumber, $startDay, $year)
            || ! checkdate($monthNumber, $endDay, $year)
            || $startDay > $endDay) {
            return null;
        }

        return [
            'start' => sprintf('%04d-%02d-%02d', $year, $monthNumber, $startDay),
            'end' => sprintf('%04d-%02d-%02d', $year, $monthNumber, $endDay),
        ];
    }

    /** @param array{start: string, end: string} $period
     * @return array<int, string>
     */
    private function payrollProductionSourceKeys(int|string|null $beneficiaryId, array $period): array
    {
        $keys = [];
        foreach (['production_records', 'production_box_records'] as $table) {
            if (! $this->schemaMetadata()->hasTable($table) || ! $this->schemaMetadata()->hasColumn($table, 'beneficiary_id')) {
                continue;
            }

            $query = DB::table($table)->where('beneficiary_id', $beneficiaryId);
            if ($table === 'production_box_records' && $this->schemaMetadata()->hasColumn($table, 'production_date')) {
                $query->whereBetween('production_date', [$period['start'], $period['end']]);
            } else {
                $hasHarvestDate = $this->schemaMetadata()->hasColumn($table, 'harvest_date');
                $hasPackingDate = $this->schemaMetadata()->hasColumn($table, 'packing_date');
                if ($hasHarvestDate && $hasPackingDate) {
                    $query->where(function ($dateQuery) use ($period): void {
                        $dateQuery->whereBetween('harvest_date', [$period['start'], $period['end']])
                            ->orWhere(function ($packingQuery) use ($period): void {
                                $packingQuery->whereNull('harvest_date')
                                    ->whereBetween('packing_date', [$period['start'], $period['end']]);
                            });
                    });
                } elseif ($hasHarvestDate) {
                    $query->whereBetween('harvest_date', [$period['start'], $period['end']]);
                } elseif ($hasPackingDate) {
                    $query->whereBetween('packing_date', [$period['start'], $period['end']]);
                } else {
                    continue;
                }
            }

            foreach ($query->get(['id']) as $record) {
                $keys[] = $table.':'.(int) $record->id;
            }
        }

        sort($keys);

        return $keys;
    }

    /** @param array<int, array{source_table: string, id: int}> $sources
     * @return array<int, string>
     */
    private function payrollSourceKeys(array $sources): array
    {
        $keys = array_map(static fn (array $source): string => $source['source_table'].':'.$source['id'], $sources);
        sort($keys);

        return $keys;
    }

    private function auditLogs(): array
    {
        if (! $this->schemaMetadata()->hasTable('audit_logs')) {
            return [];
        }

        if ($this->schemaMetadata()->hasColumn('audit_logs', 'details')) {
            $userName = $this->schemaMetadata()->hasColumn('users', 'full_name') ? 'users.full_name' : 'users.name';
            $roleSelect = $this->schemaMetadata()->hasTable('roles') && $this->schemaMetadata()->hasColumn('users', 'role_id')
                ? 'roles.code'
                : ($this->schemaMetadata()->hasColumn('users', 'role') ? 'users.role' : "''");

            return DB::table('audit_logs')
                ->leftJoin('users', 'users.id', '=', 'audit_logs.user_id')
                ->when($this->schemaMetadata()->hasTable('roles') && $this->schemaMetadata()->hasColumn('users', 'role_id'), function ($query) {
                    $query->leftJoin('roles', 'roles.id', '=', 'users.role_id');
                })
                ->selectRaw("audit_logs.id, audit_logs.module, audit_logs.action, audit_logs.details, audit_logs.created_at, $userName as user_name, $roleSelect as role")
                ->orderByDesc('audit_logs.created_at')
                ->limit(100)
                ->get()
                ->all();
        }

        return DB::table('audit_logs')
            ->selectRaw("id, module, action, description as details, logged_at as created_at, user_name, '' as role")
            ->orderByDesc('logged_at')
            ->limit(100)
            ->get()
            ->all();
    }

    private function users(): array
    {
        if (! $this->schemaMetadata()->hasTable('users')) {
            return [];
        }

        if ($this->schemaMetadata()->hasColumn('users', 'full_name')) {
            $columns = [
                'users.id',
                DB::raw('users.full_name as name'),
                'users.username',
                'users.email',
                DB::raw('roles.code as role'),
                DB::raw('users.is_active as active'),
                'users.last_login_at',
                'users.created_at',
                'users.updated_at',
            ];

            if ($this->schemaMetadata()->hasColumn('users', 'contact_information')) {
                $columns[] = 'users.contact_information';
            }

            if ($this->schemaMetadata()->hasColumn('users', 'remarks')) {
                $columns[] = 'users.remarks';
            }

            foreach (['first_name', 'middle_name', 'last_name'] as $column) {
                $columns[] = $this->schemaMetadata()->hasColumn('users', $column)
                    ? "users.$column"
                    : DB::raw("null as $column");
            }

            return DB::table('users')
                ->leftJoin('roles', 'roles.id', '=', 'users.role_id')
                ->select($columns)
                ->orderBy('users.full_name')
                ->limit(100)
                ->get()
                ->all();
        }

        $columns = [
            'id',
            'name',
            'username',
            'email',
            'role',
            'active',
            'last_login_at',
            'created_at',
            'updated_at',
        ];

        if ($this->schemaMetadata()->hasColumn('users', 'contact_information')) {
            $columns[] = 'contact_information';
        }

        if ($this->schemaMetadata()->hasColumn('users', 'remarks')) {
            $columns[] = 'remarks';
        }

        foreach (['first_name', 'middle_name', 'last_name'] as $column) {
            $columns[] = $this->schemaMetadata()->hasColumn('users', $column)
                ? $column
                : DB::raw("null as $column");
        }

        return DB::table('users')
            ->select($columns)
            ->orderBy('name')
            ->limit(100)
            ->get()
            ->all();
    }

    /**
     * @param  array{tables: array<string, bool>, columns: array<string, array<string, true>>}|null  $schemaMetadata
     */
    private function harvesters(?array &$schemaMetadata = null): array
    {
        $harvesters = collect();

        if ($this->productionClerkHasTable('users', $schemaMetadata)) {
            $nameColumn = $this->productionClerkHasColumn('users', 'full_name', $schemaMetadata) ? 'full_name' : ($this->productionClerkHasColumn('users', 'name', $schemaMetadata) ? 'name' : null);
            $activeColumn = $this->productionClerkHasColumn('users', 'is_active', $schemaMetadata) ? 'is_active' : ($this->productionClerkHasColumn('users', 'active', $schemaMetadata) ? 'active' : null);

            if ($nameColumn && $this->productionClerkHasColumn('users', 'role', $schemaMetadata)) {
                $structuredNameColumns = [];
                foreach (['first_name', 'middle_name', 'last_name'] as $column) {
                    $structuredNameColumns[] = $this->productionClerkHasColumn('users', $column, $schemaMetadata)
                        ? $column
                        : "null as $column";
                }

                $query = DB::table('users')
                    ->selectRaw('id, '.$nameColumn.' as name, email, role, '.implode(', ', $structuredNameColumns))
                    ->where('role', 'harvester');

                if ($activeColumn) {
                    $query->where($activeColumn, true);
                }

                $harvesters = $harvesters->merge($query->orderBy($nameColumn)->get());
            } elseif ($nameColumn && $this->productionClerkHasColumn('users', 'role_id', $schemaMetadata) && $this->productionClerkHasTable('roles', $schemaMetadata)) {
                $structuredNameColumns = [];
                foreach (['first_name', 'middle_name', 'last_name'] as $column) {
                    $structuredNameColumns[] = $this->productionClerkHasColumn('users', $column, $schemaMetadata)
                        ? "users.$column"
                        : "null as $column";
                }

                $query = DB::table('users')
                    ->leftJoin('roles', 'roles.id', '=', 'users.role_id')
                    ->selectRaw('users.id, users.'.$nameColumn.' as name, users.email, roles.code as role, '.implode(', ', $structuredNameColumns))
                    ->where('roles.code', 'harvester');

                if ($activeColumn) {
                    $query->where("users.$activeColumn", true);
                }

                $harvesters = $harvesters->merge($query->orderBy("users.$nameColumn")->get());
            }
        }

        if ($this->productionClerkHasTable('harvest_records', $schemaMetadata) && $this->productionClerkHasColumn('harvest_records', 'harvester_name', $schemaMetadata)) {
            $existingNames = DB::table('harvest_records')
                ->select('harvester_name')
                ->whereNotNull('harvester_name')
                ->distinct()
                ->orderBy('harvester_name')
                ->limit(200)
                ->get()
                ->map(fn ($row) => (object) [
                    'id' => null,
                    'name' => $row->harvester_name,
                    'first_name' => null,
                    'middle_name' => null,
                    'last_name' => null,
                    'email' => null,
                    'role' => 'harvester',
                ]);

            $harvesters = $harvesters->merge($existingNames);
        }

        return $harvesters
            ->filter(fn ($row) => trim((string) ($row->name ?? '')) !== '')
            ->unique(fn ($row) => strtolower(trim((string) $row->name)))
            ->values()
            ->all();
    }

    private function rolePermissions(): array
    {
        if (! $this->schemaMetadata()->hasTable('role_permissions')) {
            return [];
        }

        return DB::table('role_permissions')
            ->orderBy('role')
            ->orderBy('permission')
            ->get()
            ->all();
    }
}
