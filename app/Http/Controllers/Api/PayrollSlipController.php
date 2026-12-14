<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\PayrollBoxRateResolutionException;
use App\Http\Controllers\Controller;
use App\Models\User;
use App\Notifications\PayrollAwaitingApproval;
use App\Notifications\PayrollReturnedByManager;
use App\Notifications\PayrollReturnedForCorrection;
use App\Notifications\PayrollSubmittedForValidation;
use App\Services\PayrollDemoApprovalPolicy;
use App\Services\PayrollSettlementService;
use App\Services\PayrollSourceCorrectionWorkflow;
use App\Services\PayrollSourcePricingService;
use App\Services\PerHarvestPricingCalculator;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PayrollSlipController extends Controller
{
    private const MIN_AUTHORIZED_DEDUCTION_AMOUNT = 1;

    private const FINANCE_ASSESSMENT_KEYS = [
        'beneficiary',
        'production',
        'classification',
        'prices',
        'gross',
        'credits',
        'labor',
        'other',
        'deductions',
        'net',
    ];

    private const FINANCE_DISCREPANCY_CATEGORIES = [
        'payroll_information' => 'Payroll Information',
        'production' => 'Production Record',
        'labor' => 'Labor Cost',
        'other' => 'Other Deductions',
    ];

    /** @var array<string, array<int, string>> */
    private const PRODUCTION_CATEGORY_SOURCE_FIELDS = [
        'class_a_big_hands' => ['class_a_big_hands', 'class_a_big'],
        'class_a_small_hands' => ['class_a_small_hands', 'class_a_small'],
        'class_a_cps' => ['class_a_cps', 'class_a_cp'],
        'class_b_big_hands' => ['class_b_big_hands', 'class_b_big'],
        'class_b_small_hands' => ['class_b_small_hands', 'class_b_small'],
        'class_b_cps' => ['class_b_cps', 'class_b_cp'],
    ];

    public function statistics(): JsonResponse
    {
        if (! Schema::hasTable('payroll_slips')) {
            return response()->json([
                'pending' => 0,
                'for_validation' => 0,
                'approved' => 0,
            ]);
        }

        $statistics = DB::table('payroll_slips')
            ->selectRaw(
                'COUNT(CASE WHEN validation_status = ? THEN 1 END) AS pending, '
                .'COUNT(CASE WHEN validation_status = ? THEN 1 END) AS for_validation, '
                .'COUNT(CASE WHEN validation_status = ? AND approval_status = ? THEN 1 END) AS approved',
                ['Draft', 'Submitted for Validation', 'Validated', 'Approved'],
            )
            ->first();

        return response()->json([
            'pending' => (int) $statistics->pending,
            'for_validation' => (int) $statistics->for_validation,
            'approved' => (int) $statistics->approved,
        ]);
    }

    public function dashboard(Request $request): JsonResponse
    {
        $payload = $request->validate([
            'payroll_period' => ['required', 'string', 'max:100'],
        ]);

        if (! Schema::hasTable('payroll_slips')) {
            return response()->json([
                'counts' => [
                    'draft' => 0,
                    'for_validation' => 0,
                    'approved' => 0,
                ],
                'financial_summary' => [
                    'gross_income' => '0',
                    'total_deductions' => '0',
                    'net_payroll' => '0',
                ],
                'action_required' => [],
                'recent_payrolls' => [],
            ]);
        }

        $periodQuery = DB::table('payroll_slips')
            ->where('payroll_period', $payload['payroll_period']);

        $counts = (clone $periodQuery)
            ->selectRaw(
                "COUNT(CASE WHEN validation_status = ? AND COALESCE(approval_status, '') <> ? THEN 1 END) AS draft, "
                ."COUNT(CASE WHEN validation_status = ? AND COALESCE(approval_status, '') <> ? THEN 1 END) AS for_validation, "
                .'COUNT(CASE WHEN approval_status = ? THEN 1 END) AS approved',
                ['Draft', 'Approved', 'Submitted for Validation', 'Approved', 'Approved'],
            )
            ->first();

        $grossAmountColumn = Schema::hasColumn('payroll_slips', 'gross_amount')
            ? 'gross_amount'
            : 'gross_income';
        $netAmountColumn = Schema::hasColumn('payroll_slips', 'net_amount')
            ? 'net_amount'
            : 'net_income';

        $financialSummary = (clone $periodQuery)
            ->where('approval_status', 'Approved')
            ->selectRaw(
                "COALESCE(SUM({$grossAmountColumn}), 0) AS gross_income, "
                .'COALESCE(SUM(total_deductions), 0) AS total_deductions, '
                ."COALESCE(SUM({$netAmountColumn}), 0) AS net_payroll",
            )
            ->first();

        $updatedAtColumn = Schema::hasColumn('payroll_slips', 'updated_at')
            ? 'updated_at'
            : (Schema::hasColumn('payroll_slips', 'created_at') ? 'created_at' : null);
        $returnedAtColumn = Schema::hasColumn('payroll_slips', 'returned_at')
            ? 'returned_at'
            : $updatedAtColumn;
        $returnedAtSelect = Schema::hasColumn('payroll_slips', 'returned_at')
            ? 'returned_at'
            : ($updatedAtColumn === null ? 'NULL AS returned_at' : "{$updatedAtColumn} AS returned_at");
        $returnRemarksSelect = Schema::hasColumn('payroll_slips', 'return_remarks')
            ? 'return_remarks'
            : 'NULL AS return_remarks';
        $returnReasonSelect = Schema::hasColumn('payroll_slips', 'return_reason')
            ? 'return_reason'
            : 'NULL AS return_reason';
        $actionRequired = (clone $periodQuery)
            ->where('validation_status', 'Returned for Correction')
            ->whereRaw("COALESCE(approval_status, '') <> ?", ['Approved'])
            ->select([
                'id',
                'slip_no',
                'beneficiary_name',
                DB::raw($returnedAtSelect),
                DB::raw($returnRemarksSelect),
                DB::raw($returnReasonSelect),
            ])
            ->when($returnedAtColumn !== null, static fn (Builder $query) => $query->orderByDesc($returnedAtColumn))
            ->orderByDesc('id')
            ->get();

        $recentPayrollQuery = (clone $periodQuery)
            ->select([
                'id',
                'slip_no',
                'beneficiary_name',
                'validation_status',
                'approval_status',
                DB::raw("{$netAmountColumn} AS net_income"),
            ]);

        if ($updatedAtColumn !== null) {
            $recentPayrollQuery
                ->addSelect(DB::raw("{$updatedAtColumn} AS updated_at"));
        } elseif (
            Schema::hasTable('audit_logs')
            && Schema::hasColumn('audit_logs', 'module')
            && Schema::hasColumn('audit_logs', 'created_at')
            && (Schema::hasColumn('audit_logs', 'details') || Schema::hasColumn('audit_logs', 'description'))
        ) {
            $auditDetailsColumn = Schema::hasColumn('audit_logs', 'details') ? 'details' : 'description';
            $lastPayrollActivity = DB::table('audit_logs')
                ->select('created_at')
                ->where('module', 'Payroll')
                ->whereRaw("COALESCE({$auditDetailsColumn}, '') LIKE '%' || payroll_slips.slip_no || '%' ")
                ->orderByDesc('created_at')
                ->orderByDesc('id')
                ->limit(1);

            $recentPayrollQuery
                ->selectSub($lastPayrollActivity, 'updated_at');
        } else {
            $recentPayrollQuery->addSelect(DB::raw('NULL AS updated_at'));
        }

        $recentPayrolls = DB::query()
            ->fromSub($recentPayrollQuery, 'recent_payrolls')
            ->orderByRaw('CASE WHEN updated_at IS NULL THEN 1 ELSE 0 END')
            ->orderByDesc('updated_at')
            ->orderByDesc('id')
            ->limit(5)
            ->get();

        return response()->json([
            'counts' => [
                'draft' => (int) ($counts->draft ?? 0),
                'for_validation' => (int) ($counts->for_validation ?? 0),
                'approved' => (int) ($counts->approved ?? 0),
            ],
            'financial_summary' => [
                'gross_income' => BigDecimal::of((string) ($financialSummary->gross_income ?? '0'))
                    ->toScale(2, RoundingMode::UNNECESSARY)
                    ->toString(),
                'total_deductions' => BigDecimal::of((string) ($financialSummary->total_deductions ?? '0'))
                    ->toScale(2, RoundingMode::UNNECESSARY)
                    ->toString(),
                'net_payroll' => BigDecimal::of((string) ($financialSummary->net_payroll ?? '0'))
                    ->toScale(2, RoundingMode::UNNECESSARY)
                    ->toString(),
            ],
            'action_required' => $actionRequired,
            'recent_payrolls' => $recentPayrolls,
        ]);
    }

    public function productionSources(Request $request): JsonResponse
    {
        $payload = $request->validate([
            'beneficiary_id' => ['required', 'integer', 'min:1', Rule::exists('beneficiaries', 'id')],
            'payroll_period' => ['required', 'string', 'max:100'],
            'current_payroll_slip_id' => ['nullable', 'integer', 'min:1', Rule::exists('payroll_slips', 'id')],
            'after_source_table' => ['nullable', 'required_with:after_id', Rule::in(['production_records', 'production_box_records'])],
            'after_id' => ['nullable', 'required_with:after_source_table', 'integer', 'min:1'],
            'per_page' => ['sometimes', 'integer', 'min:1', 'max:100'],
        ]);

        $period = $this->payrollPeriodDateRange($payload['payroll_period']);
        abort_if($period === null, 422, 'Use a valid payroll period such as December 1-15, 2026.');

        if (isset($payload['current_payroll_slip_id'])) {
            $currentSlip = DB::table('payroll_slips')->where('id', (int) $payload['current_payroll_slip_id'])->first();
            abort_if(
                ! $currentSlip
                    || (int) $currentSlip->beneficiary_id !== (int) $payload['beneficiary_id']
                    || (string) $currentSlip->payroll_period !== $payload['payroll_period'],
                404,
                'The selected payroll slip does not match this beneficiary and payroll period.',
            );
        }

        $perPage = (int) ($payload['per_page'] ?? 100);
        $sourceQueries = array_values(array_filter([
            $this->payrollProductionSourceQuery('production_records', (int) $payload['beneficiary_id'], $period),
            $this->payrollProductionSourceQuery('production_box_records', (int) $payload['beneficiary_id'], $period),
        ]));

        if ($sourceQueries === []) {
            return response()->json([
                'data' => [],
                'has_more' => false,
                'next_cursor' => null,
                'per_page' => $perPage,
            ]);
        }

        $union = array_shift($sourceQueries);
        foreach ($sourceQueries as $sourceQuery) {
            $union->unionAll($sourceQuery);
        }

        $query = DB::query()->fromSub($union, 'payroll_production_sources');
        if (Schema::hasTable('payroll_slip_production_sources')) {
            $query->whereNotExists(function (Builder $allocationQuery) use ($payload): void {
                $allocationQuery
                    ->selectRaw('1')
                    ->from('payroll_slip_production_sources as allocations')
                    ->whereColumn('allocations.source_table', 'payroll_production_sources.source_table')
                    ->whereColumn('allocations.source_record_id', 'payroll_production_sources.id')
                    ->when(
                        isset($payload['current_payroll_slip_id']),
                        static fn (Builder $allocationQuery) => $allocationQuery->where('allocations.payroll_slip_id', '<>', (int) $payload['current_payroll_slip_id']),
                    );
            });
        }
        $this->excludeLegacyPayrollProductionAllocations(
            $query,
            'payroll_production_sources',
            currentPayrollSlipId: isset($payload['current_payroll_slip_id']) ? (int) $payload['current_payroll_slip_id'] : null,
        );

        if (isset($payload['after_source_table'], $payload['after_id'])) {
            $query->where(function (Builder $cursorQuery) use ($payload): void {
                $cursorQuery
                    ->where('source_table', '>', $payload['after_source_table'])
                    ->orWhere(function (Builder $sameTableQuery) use ($payload): void {
                        $sameTableQuery
                            ->where('source_table', $payload['after_source_table'])
                            ->where('id', '>', (int) $payload['after_id']);
                    });
            });
        }

        $sources = $query
            ->orderBy('source_table')
            ->orderBy('id')
            ->limit($perPage + 1)
            ->get();
        $hasMore = $sources->count() > $perPage;
        if ($hasMore) {
            $sources = $sources->take($perPage);
        }

        $lastSource = $sources->last();

        return response()->json([
            'data' => $sources->values(),
            'has_more' => $hasMore,
            'next_cursor' => $hasMore && $lastSource
                ? ['source_table' => $lastSource->source_table, 'id' => (int) $lastSource->id]
                : null,
            'per_page' => $perPage,
        ]);
    }

    public function productionAvailability(Request $request): JsonResponse
    {
        $payload = $request->validate([
            'payroll_period' => ['required', 'string', 'max:100'],
        ]);

        $period = $this->payrollPeriodDateRange($payload['payroll_period']);
        abort_if($period === null, 422, 'Use a valid payroll period such as December 1-15, 2026.');
        abort_unless(
            Schema::hasTable('payroll_slip_production_sources') && Schema::hasTable('payroll_slips'),
            503,
            'Payroll source allocation tracking is unavailable. Refresh after the payroll setup is restored.',
        );

        $availableByBeneficiary = [];
        foreach (['production_records', 'production_box_records'] as $table) {
            $query = $this->payrollAvailabilitySourceQuery($table, $period);
            if (! $query) {
                continue;
            }

            foreach ($query->get() as $summary) {
                $beneficiaryId = (int) $summary->beneficiary_id;
                $availableByBeneficiary[$beneficiaryId] ??= [
                    'available_record_count' => 0,
                    'latest_production_date' => null,
                ];
                $availableByBeneficiary[$beneficiaryId]['available_record_count'] += (int) $summary->available_record_count;
                $latestDate = (string) $summary->latest_production_date;
                if ($latestDate !== ''
                    && ($availableByBeneficiary[$beneficiaryId]['latest_production_date'] === null
                        || $latestDate > $availableByBeneficiary[$beneficiaryId]['latest_production_date'])) {
                    $availableByBeneficiary[$beneficiaryId]['latest_production_date'] = $latestDate;
                }
            }
        }

        $existingSlips = [];
        if (Schema::hasColumn('payroll_slips', 'beneficiary_id')
            && Schema::hasColumn('payroll_slips', 'payroll_period')
            && Schema::hasColumn('payroll_slips', 'validation_status')
            && Schema::hasColumn('payroll_slips', 'approval_status')) {
            $slipColumns = ['id', 'beneficiary_id', 'validation_status', 'approval_status'];
            $slipColumns[] = Schema::hasColumn('payroll_slips', 'slip_no') ? 'slip_no' : DB::raw('CAST(id AS TEXT) as slip_no');

            foreach (DB::table('payroll_slips')
                ->where('payroll_period', $payload['payroll_period'])
                ->whereNotNull('beneficiary_id')
                ->orderBy('id')
                ->get($slipColumns) as $slip) {
                $beneficiaryId = (int) $slip->beneficiary_id;
                $existingSlips[$beneficiaryId][] = [
                    'id' => (int) $slip->id,
                    'slip_no' => (string) $slip->slip_no,
                    'validation_status' => (string) $slip->validation_status,
                    'approval_status' => (string) $slip->approval_status,
                ];
            }
        }

        $beneficiaryIds = array_values(array_unique([
            ...array_keys($availableByBeneficiary),
            ...array_keys($existingSlips),
        ]));
        if ($beneficiaryIds === []) {
            return response()->json([
                'payroll_period' => $payload['payroll_period'],
                'data' => [],
            ]);
        }

        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $codeColumn = Schema::hasColumn('beneficiaries', 'code')
            ? 'code'
            : (Schema::hasColumn('beneficiaries', 'beneficiary_code') ? 'beneficiary_code' : null);
        $beneficiarySelect = [
            'id',
            DB::raw("$nameColumn as beneficiary_name"),
            $codeColumn ? DB::raw("$codeColumn as beneficiary_code") : DB::raw('null as beneficiary_code'),
        ];
        $beneficiaries = DB::table('beneficiaries')
            ->whereIn('id', $beneficiaryIds)
            ->get($beneficiarySelect)
            ->keyBy('id');

        $ambiguousBeneficiaryIds = array_fill_keys($this->ambiguousPayrollProductionBeneficiaryIds($period), true);
        $data = collect($beneficiaryIds)
            ->map(function (int $beneficiaryId) use ($availableByBeneficiary, $existingSlips, $beneficiaries, $ambiguousBeneficiaryIds): array {
                $beneficiary = $beneficiaries->get($beneficiaryId);
                $availability = $availableByBeneficiary[$beneficiaryId] ?? [
                    'available_record_count' => 0,
                    'latest_production_date' => null,
                ];

                return [
                    'beneficiary_id' => $beneficiaryId,
                    'beneficiary_name' => (string) ($beneficiary->beneficiary_name ?? ''),
                    'beneficiary_code' => (string) ($beneficiary->beneficiary_code ?? ''),
                    ...$availability,
                    'requires_review' => isset($ambiguousBeneficiaryIds[$beneficiaryId]),
                    'existing_slips' => $existingSlips[$beneficiaryId] ?? [],
                ];
            })
            ->sortBy(fn (array $row): string => mb_strtolower($row['beneficiary_name']))
            ->values();

        return response()->json([
            'payroll_period' => $payload['payroll_period'],
            'data' => $data,
        ]);
    }

    public function showForPayrollPersonnel(int $id): JsonResponse
    {
        abort_unless(Schema::hasTable('payroll_slips'), 404, 'Payroll slip not found.');

        $slip = $this->findSlip($id);
        abort_if(! $slip, 404, 'Payroll slip not found.');

        if (($slip->validation_status ?? null) === 'Returned for Correction') {
            $slip->correction_discrepancies = $this->latestPayrollCorrectionDiscrepancies($id);
        }

        return response()->json($slip);
    }

    /** @return array<int, array{key: string, reason: string, source_records?: array<int, array<string, mixed>>}> */
    private function latestPayrollCorrectionDiscrepancies(int $payrollSlipId): array
    {
        if (! Schema::hasTable('payroll_finance_assessment_batches')
            || ! Schema::hasTable('payroll_finance_assessments')
            || ! Schema::hasColumn('payroll_finance_assessment_batches', 'decision')
            || ! Schema::hasColumn('payroll_finance_assessments', 'assessment_batch_id')
            || ! Schema::hasColumn('payroll_finance_assessments', 'assessment_key')
            || ! Schema::hasColumn('payroll_finance_assessments', 'result')) {
            return [];
        }

        $latestBatch = DB::table('payroll_finance_assessment_batches')
            ->where('payroll_slip_id', $payrollSlipId)
            ->orderByDesc('id')
            ->first(['id', 'decision']);

        if (! $latestBatch || $latestBatch->decision !== 'returned') {
            return [];
        }

        $assessmentColumns = ['id', 'assessment_key', 'result'];
        $hasReasonColumn = Schema::hasColumn('payroll_finance_assessments', 'reason');
        if ($hasReasonColumn) {
            $assessmentColumns[] = 'reason';
        }

        return DB::table('payroll_finance_assessments')
            ->where('assessment_batch_id', $latestBatch->id)
            ->where('result', 'Not Matched')
            ->orderBy('id')
            ->get($assessmentColumns)
            ->map(function (object $assessment) use ($hasReasonColumn): array {
                $item = [
                    'key' => (string) $assessment->assessment_key,
                    'reason' => $hasReasonColumn ? (string) ($assessment->reason ?? '') : '',
                ];
                if ($assessment->assessment_key === 'production'
                    && Schema::hasTable('payroll_source_correction_requests')) {
                    $item['source_records'] = DB::table('payroll_source_correction_requests')
                        ->where('assessment_id', $assessment->id)
                        ->orderBy('id')
                        ->get([
                            'source_table',
                            'source_record_id',
                            'source_reference',
                            'status',
                            'source_correction_reason',
                            'corrected_by_name',
                            'source_updated_at',
                            'payroll_refreshed_at',
                            'verified_at',
                        ])
                        ->map(static fn (object $source): array => [
                            'source_table' => (string) $source->source_table,
                            'source_record_id' => (int) $source->source_record_id,
                            'source_reference' => (string) $source->source_reference,
                            'status' => (string) $source->status,
                            'source_correction_reason' => $source->source_correction_reason,
                            'corrected_by_name' => $source->corrected_by_name,
                            'source_updated_at' => $source->source_updated_at,
                            'payroll_refreshed_at' => $source->payroll_refreshed_at,
                            'verified_at' => $source->verified_at,
                        ])
                        ->all();
                }

                return $item;
            })
            ->all();
    }

    public function pricingPreview(
        Request $request,
        PayrollSourcePricingService $sourcePricingService,
        PayrollSettlementService $settlementService,
    ): JsonResponse {
        $payload = $request->validate([
            'beneficiary_id' => ['required', 'integer', Rule::exists('beneficiaries', 'id')],
            'payroll_period' => ['required', 'string', 'max:255'],
            'production_sources' => ['required', 'array', 'min:1'],
            'production_sources.*.source_table' => ['required', Rule::in(['production_records', 'production_box_records'])],
            'production_sources.*.id' => ['required', 'integer', 'min:1'],
            'current_payroll_slip_id' => ['nullable', 'integer', 'min:1'],
            'previous_balance' => ['nullable', 'numeric', 'min:0', 'decimal:0,2'],
            'labor_cost' => ['nullable', 'numeric', 'min:0', 'decimal:0,2'],
            'other_deduction_items' => ['nullable', 'array'],
            'other_deduction_items.*.type' => ['required_with:other_deduction_items', 'string', 'max:255'],
            'other_deduction_items.*.amount' => ['required_with:other_deduction_items', 'numeric', 'min:'.self::MIN_AUTHORIZED_DEDUCTION_AMOUNT, 'decimal:0,2'],
        ]);

        try {
            $currentSlip = null;
            $currentSlipId = isset($payload['current_payroll_slip_id']) ? (int) $payload['current_payroll_slip_id'] : null;
            $requiredSources = null;
            if ($currentSlipId !== null) {
                $currentSlip = DB::table('payroll_slips')->where('id', $currentSlipId)->first();
                abort_if(! $currentSlip, 404, 'Payroll slip not found.');
                abort_unless((int) $currentSlip->beneficiary_id === (int) $payload['beneficiary_id']
                    && (string) $currentSlip->payroll_period === $payload['payroll_period'], 422, 'The selected beneficiary and period do not match the payroll slip being edited.');
                abort_unless(in_array($currentSlip->validation_status ?? 'Draft', ['Draft', 'Returned for Correction'], true), 422, 'Only Draft or returned payroll slips can be previewed for editing.');
                abort_if(empty($currentSlip->pricing_calculation_rule_id), 422, 'Legacy PHP-priced payrolls keep their existing saved-rate editing workflow.');
                $requiredSources = $this->storedProductionSources($currentSlip);
            }

            $production = $this->productionSourceSummary(
                (int) $payload['beneficiary_id'],
                $payload['payroll_period'],
                $payload['production_sources'],
                currentPayrollSlipId: $currentSlipId,
                requiredProductionSources: $requiredSources,
                allowNewProductionSources: $currentSlipId !== null,
            );
            $pricedSources = $sourcePricingService->priceSources(
                $production['source_details'],
                $currentSlipId,
                requireSavedSnapshots: $currentSlipId !== null,
            );
            $this->assertPricingSourcesMatchProduction($pricedSources, $production['source_details']);
            $credits = $this->outstandingCreditTransactions((int) $payload['beneficiary_id']);
            $creditAmount = $settlementService->sumMoneyAmounts($credits->pluck('remaining_balance')->all(), 'Material credit deduction');
            $otherDeductions = $settlementService->sumMoneyAmounts(
                array_column($payload['other_deduction_items'] ?? [], 'amount'),
                'Other deductions',
            );
            $settlement = $settlementService->settle(
                array_column($pricedSources, 'source_gross_php_exact'),
                $creditAmount,
                $currentSlip?->previous_balance ?? $payload['previous_balance'] ?? '0.00',
                $payload['labor_cost'] ?? '0.00',
                $otherDeductions,
            );
            $eligibilityFingerprint = $this->payrollEligibilityFingerprint(
                (int) $payload['beneficiary_id'],
                (string) $payload['payroll_period'],
                $production['source_details'],
                $credits,
            );

            return response()->json([
                'pricing_mode' => 'manager_usd',
                'sources' => $pricedSources,
                'credit_transactions' => $this->creditTransactionsForPreview($credits),
                'eligibility_fingerprint' => $eligibilityFingerprint,
                'settlement' => $settlement,
                'is_final_payable' => false,
            ]);
        } catch (PayrollBoxRateResolutionException $exception) {
            $status = $exception->reason === PayrollBoxRateResolutionException::AMBIGUOUS_EFFECTIVE_DATE ? 409 : 422;

            return response()->json(['message' => $exception->getMessage()], $status);
        } catch (\DomainException|\InvalidArgumentException|\OverflowException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }
    }

    public function store(
        Request $request,
        PayrollSourcePricingService $sourcePricingService,
        PayrollSettlementService $settlementService,
    ): JsonResponse {
        $requestPayload = $this->validatedPayload($request);
        abort_unless(($requestPayload['pricing_mode'] ?? null) === 'manager_usd', 422, 'New payroll slips must use Manager-controlled Box Rates.');
        abort_if($requestPayload['validation_status'] !== 'Draft', 422, 'New payroll slips must be saved as Draft before they can be submitted for validation.');
        if (app(PayrollSettlementService::class)->sumMoneyAmounts([$requestPayload['previous_balance'] ?? '0.00'], 'Previous balance') !== '0.00') {
            $this->rejectPayrollMismatch('previous_balance', 'Previous unpaid balance is unavailable without a verified obligation source and must be zero for new payroll slips.');
        }

        $actor = $request->user();
        abort_unless($actor instanceof User, 401, 'Authentication is required.');

        try {
            $record = DB::transaction(function () use ($requestPayload, $actor, $sourcePricingService, $settlementService): object {
                DB::table('beneficiaries')->where('id', $requestPayload['beneficiary_id'])->lockForUpdate()->first();
                abort_if(
                    DB::table('payroll_slips')
                        ->where('beneficiary_id', $requestPayload['beneficiary_id'])
                        ->where('payroll_period', $requestPayload['payroll_period'])
                        ->exists(),
                    409,
                    'A payroll slip already exists for this beneficiary and period. Edit that slip to preserve one consolidated payroll.',
                );

                $payload = $this->calculateManagerPayrollPayload(
                    $requestPayload,
                    $sourcePricingService,
                    $settlementService,
                    lockProductionSources: true,
                    expectedEligibilityFingerprint: $requestPayload['source_eligibility_fingerprint'],
                );
                $slipNo = $payload['slip_no'] ?? $this->nextSlipNo();
                $values = $this->values($payload, $slipNo);

                $id = DB::table('payroll_slips')->insertGetId($values);
                $this->syncOtherDeductions($id, $payload['other_deduction_items'] ?? []);
                $this->syncProductionSources($id, $payload['production_sources']);
                $sourcePricingService->createMissingSnapshots($id, $payload['pricing_sources'], $actor, PayrollSettlementService::PROVISIONAL_RULE_ID);
                $this->recordAudit($payload['user_id'] ?? null, $payload['user_name'] ?? null, 'Created', "Created payroll slip {$slipNo}");
                $createdRecord = $this->findSlip($id);

                return $createdRecord;
            });
        } catch (QueryException $exception) {
            if (! $this->isProductionSourceAllocationConflict($exception)) {
                throw $exception;
            }

            $this->rejectPayrollMismatch('production_sources', 'A production source record is already allocated to another payroll slip.');
        } catch (PayrollBoxRateResolutionException $exception) {
            $status = $exception->reason === PayrollBoxRateResolutionException::AMBIGUOUS_EFFECTIVE_DATE ? 409 : 422;

            return response()->json(['message' => $exception->getMessage()], $status);
        } catch (\DomainException|\InvalidArgumentException|\OverflowException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }

        return response()->json($record, 201);
    }

    public function update(
        Request $request,
        int $id,
        PayrollSourcePricingService $sourcePricingService,
        PayrollSettlementService $settlementService,
        PayrollSourceCorrectionWorkflow $sourceCorrectionWorkflow,
    ): JsonResponse {
        $requestPayload = $this->validatedPayload($request);
        $authenticatedSubmitter = $request->user();
        abort_unless($authenticatedSubmitter instanceof User, 401, 'Authentication is required.');
        $authenticatedSubmitterName = (string) $request->attributes->get('authenticated_name', $authenticatedSubmitter->name);

        try {
            $record = DB::transaction(function () use ($id, $requestPayload, $authenticatedSubmitter, $authenticatedSubmitterName, $sourcePricingService, $settlementService, $sourceCorrectionWorkflow): object {
                $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
                abort_if(! $current, 404, 'Payroll slip not found.');

                $currentStatus = $current->validation_status ?? 'Draft';
                abort_if(($current->approval_status ?? '') === 'Approved', 422, 'Approved payroll slips cannot be edited.');
                abort_unless(in_array($currentStatus, ['Draft', 'Returned for Correction'], true), 422, 'Only Draft or returned payroll slips can be edited.');

                $savedPreviousBalance = $current->previous_balance ?? 0;
                if (array_key_exists('previous_balance', $requestPayload)
                    && $requestPayload['previous_balance'] !== null
                    && $this->moneyToCents($requestPayload['previous_balance']) !== $this->moneyToCents($savedPreviousBalance)) {
                    $this->rejectPayrollMismatch('previous_balance', 'An existing previous unpaid balance is preserved and cannot be changed without a verified obligation source.');
                }
                $requestPayload['previous_balance'] = $savedPreviousBalance;
                $currentSources = $this->storedProductionSources($current);
                $sourceCorrectionRequests = $currentStatus === 'Returned for Correction'
                    ? $sourceCorrectionWorkflow->sourceUpdatedRequestsForPayroll($id)
                    : [];

                $isManagerPriced = ! empty($current->pricing_calculation_rule_id);
                if ($isManagerPriced) {
                    abort_unless(($requestPayload['pricing_mode'] ?? null) === 'manager_usd', 422, 'Manager-priced payrolls must retain their saved per-harvest pricing snapshots.');
                    $payload = $this->calculateManagerPayrollPayload(
                        $requestPayload,
                        $sourcePricingService,
                        $settlementService,
                        lockProductionSources: true,
                        currentPayrollSlipId: $id,
                        currentPayrollSlip: $current,
                        requiredProductionSources: $currentSources,
                        allowNewProductionSources: true,
                        expectedEligibilityFingerprint: $requestPayload['source_eligibility_fingerprint'],
                    );
                } else {
                    abort_if(($requestPayload['pricing_mode'] ?? null) === 'manager_usd', 422, 'Legacy PHP-priced payrolls cannot be converted without an authorized correction workflow.');
                    $payload = $this->calculatePayrollPayload(
                        $requestPayload,
                        lockProductionSources: true,
                        currentPayrollSlipId: $id,
                        requiredProductionSources: $currentSources,
                    );
                }
                if ($currentStatus === 'Returned for Correction' && $payload['validation_status'] === 'Draft') {
                    $payload['validation_status'] = 'Returned for Correction';
                }

                DB::table('payroll_slips')->where('id', $id)->update($this->values($payload, $current->slip_no ?? null, $current));
                $this->syncOtherDeductions($id, $payload['other_deduction_items'] ?? []);
                $this->syncProductionSources($id, $payload['production_sources']);
                if ($isManagerPriced) {
                    $sourcePricingService->createMissingSnapshots(
                        $id,
                        $payload['pricing_sources'],
                        $authenticatedSubmitter,
                        PayrollSettlementService::PROVISIONAL_RULE_ID,
                    );
                    if ($sourceCorrectionRequests !== []) {
                        $sourcePricingService->appendCorrectedSourceRevisions(
                            $id,
                            $payload['pricing_sources'],
                            $sourceCorrectionRequests,
                            $authenticatedSubmitter,
                        );
                    }
                }
                if ($sourceCorrectionRequests !== []) {
                    $sourceCorrectionWorkflow->markRequestsRefreshed(
                        array_map(static fn (object $correction): int => (int) $correction->id, $sourceCorrectionRequests),
                    );
                }
                if ($payload['validation_status'] === 'Submitted for Validation') {
                    abort_if(
                        $sourceCorrectionWorkflow->hasUnrefreshedRequests($id),
                        422,
                        'Every flagged production record must be corrected and refreshed before payroll can be resubmitted.',
                    );
                }

                $updatedRecord = $this->findSlip($id);
                $isResubmission = $currentStatus === 'Returned for Correction'
                    && $payload['validation_status'] === 'Submitted for Validation';
                $isSubmission = $currentStatus !== 'Submitted for Validation'
                    && $payload['validation_status'] === 'Submitted for Validation';
                $this->recordAudit(
                    $payload['user_id'] ?? null,
                    $payload['user_name'] ?? null,
                    $isResubmission ? 'Resubmitted' : 'Updated',
                    $isResubmission
                        ? "Resubmitted corrected payroll slip {$updatedRecord->slip_no} for validation"
                        : "Updated payroll slip {$updatedRecord->slip_no}"
                );

                if ($isSubmission) {
                    $this->notifyActiveFinanceOfficers($updatedRecord, $authenticatedSubmitter, $authenticatedSubmitterName);
                }

                return $updatedRecord;
            });
        } catch (QueryException $exception) {
            if (! $this->isProductionSourceAllocationConflict($exception)) {
                throw $exception;
            }

            $this->rejectPayrollMismatch('production_sources', 'A production source record is already allocated to another payroll slip.');
        } catch (PayrollBoxRateResolutionException $exception) {
            $status = $exception->reason === PayrollBoxRateResolutionException::AMBIGUOUS_EFFECTIVE_DATE ? 409 : 422;

            return response()->json(['message' => $exception->getMessage()], $status);
        } catch (\DomainException|\InvalidArgumentException|\OverflowException $exception) {
            return response()->json(['message' => $exception->getMessage()], 422);
        }

        return response()->json($record);
    }

    public function submit(
        Request $request,
        int $id,
        PayrollSourcePricingService $sourcePricingService,
        PerHarvestPricingCalculator $pricingCalculator,
        PayrollSettlementService $settlementService,
        PayrollSourceCorrectionWorkflow $sourceCorrectionWorkflow,
    ): JsonResponse {
        $payload = $request->validate([
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
            'source_eligibility_fingerprint' => ['nullable', 'string', 'regex:/^[a-f0-9]{64}$/i'],
        ]);
        $authenticatedSubmitter = $request->user();
        abort_unless($authenticatedSubmitter instanceof User, 401, 'Authentication is required.');
        $authenticatedSubmitterName = (string) $request->attributes->get('authenticated_name', $authenticatedSubmitter->name);

        $record = DB::transaction(function () use ($id, $payload, $authenticatedSubmitter, $authenticatedSubmitterName, $sourcePricingService, $pricingCalculator, $settlementService, $sourceCorrectionWorkflow): object {
            $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
            abort_if(! $current, 404, 'Payroll slip not found.');
            abort_if(($current->approval_status ?? '') === 'Approved', 422, 'Approved payroll slips cannot be submitted again.');
            abort_unless(in_array($current->validation_status ?? 'Draft', ['Draft', 'Returned for Correction'], true), 422, 'Only Draft or returned payroll slips can be submitted for validation.');
            abort_if($sourceCorrectionWorkflow->hasUnrefreshedRequests($id), 422, 'A flagged production record still needs correction or payroll refresh before resubmission.');

            $credits = $this->outstandingCreditTransactions((int) $current->beneficiary_id, lockForUpdate: true);
            if (! empty($current->pricing_calculation_rule_id)) {
                abort_unless(
                    is_string($payload['source_eligibility_fingerprint'] ?? null),
                    422,
                    'Refresh and review the production and material credit details before submitting this payroll.',
                );
                $currentSources = $this->storedProductionSources($current);
                $production = $this->productionSourceSummary(
                    (int) $current->beneficiary_id,
                    (string) $current->payroll_period,
                    $currentSources,
                    lockForUpdate: true,
                    currentPayrollSlipId: $id,
                    requiredProductionSources: $currentSources,
                    allowNewProductionSources: true,
                );
                $this->assertEligibilityFingerprintMatches(
                    $payload['source_eligibility_fingerprint'],
                    (int) $current->beneficiary_id,
                    (string) $current->payroll_period,
                    $production['source_details'],
                    $credits,
                );
            }
            $this->assertPayrollProductionAndFinancialsMatch($current, $credits, $sourcePricingService, $pricingCalculator, $settlementService);

            $isResubmission = ($current->validation_status ?? '') === 'Returned for Correction';
            $values = [
                'validation_status' => 'Submitted for Validation',
                'approval_status' => 'Pending Approval',
                'submitted_at' => now(),
            ];
            $this->putIfColumn($values, 'validated_by', null);
            $this->putIfColumn($values, 'validated_at', null);
            $this->putIfColumn($values, 'approved_by', null);
            $this->putIfColumn($values, 'approved_at', null);

            if ($isResubmission) {
                $this->putIfColumn($values, 'resubmitted_at', now());
                $this->putIfColumn($values, 'resubmission_count', (int) ($current->resubmission_count ?? 0) + 1);
            }

            DB::table('payroll_slips')->where('id', $id)->update($values);
            $record = $this->findSlip($id);
            $this->notifyActiveFinanceOfficers($record, $authenticatedSubmitter, $authenticatedSubmitterName);
            $this->recordAudit(
                $payload['user_id'] ?? null,
                $payload['user_name'] ?? null,
                $isResubmission ? 'Resubmitted' : 'Submitted',
                $isResubmission
                    ? "Resubmitted corrected payroll slip {$record->slip_no} for validation"
                    : "Payroll slip {$record->slip_no} submitted for validation"
            );

            return $record;
        });

        return response()->json($record);
    }

    private function notifyActiveFinanceOfficers(object $record, User $submitter, string $submitterName): void
    {
        $activeColumn = Schema::hasColumn('users', 'is_active')
            ? 'is_active'
            : (Schema::hasColumn('users', 'active') ? 'active' : null);
        if ($activeColumn === null) {
            return;
        }

        $reviewerQuery = DB::table('users as users');
        if (Schema::hasColumn('users', 'role_id') && Schema::hasTable('roles')) {
            $reviewerQuery->join('roles', 'roles.id', '=', 'users.role_id')
                ->where('roles.code', 'finance_officer');
        } elseif (Schema::hasColumn('users', 'role')) {
            $reviewerQuery->where('users.role', 'finance_officer');
        } else {
            return;
        }

        $reviewerIds = $reviewerQuery
            ->where("users.{$activeColumn}", true)
            ->pluck('users.id');

        $submittedAt = Carbon::parse($record->submitted_at ?? now())->toIso8601String();
        $notificationData = [
            'title' => 'Payroll Submitted for Validation',
            'payroll_slip_id' => (int) $record->id,
            'slip_no' => (string) ($record->slip_no ?? $record->id),
            'beneficiary_id' => isset($record->beneficiary_id) ? (int) $record->beneficiary_id : null,
            'beneficiary_name' => $record->beneficiary_name ?? null,
            'submitter_id' => (int) $submitter->getAuthIdentifier(),
            'submitter_name' => $submitterName,
            'submitted_at' => $submittedAt,
            'status' => 'Submitted for Validation',
            'message' => 'A payroll slip is awaiting Finance Officer validation.',
        ];

        foreach (User::query()->whereKey($reviewerIds)->get() as $financeOfficer) {
            $financeOfficer->notify(new PayrollSubmittedForValidation($notificationData));
        }
    }

    private function notifyActiveManagerAdminsOfValidatedPayroll(
        object $record,
        int $financeOfficerId,
        string $financeOfficerName,
        Carbon $validatedAt,
    ): void {
        $activeColumn = Schema::hasColumn('users', 'is_active')
            ? 'is_active'
            : (Schema::hasColumn('users', 'active') ? 'active' : null);
        if ($activeColumn === null) {
            return;
        }

        $managerQuery = DB::table('users as users');
        if (Schema::hasColumn('users', 'role_id') && Schema::hasTable('roles')) {
            $managerQuery->join('roles', 'roles.id', '=', 'users.role_id')
                ->where('roles.code', 'manager_admin');
        } elseif (Schema::hasColumn('users', 'role')) {
            $managerQuery->where('users.role', 'manager_admin');
        } else {
            return;
        }

        $managerIds = $managerQuery
            ->where("users.{$activeColumn}", true)
            ->pluck('users.id');

        $notificationData = [
            'title' => 'Payroll Awaiting Approval',
            'payroll_slip_id' => (int) $record->id,
            'slip_no' => (string) ($record->slip_no ?? $record->id),
            'beneficiary_id' => isset($record->beneficiary_id) ? (int) $record->beneficiary_id : null,
            'beneficiary_name' => $record->beneficiary_name ?? null,
            'payroll_period' => $record->payroll_period ?? null,
            'finance_officer_id' => $financeOfficerId,
            'finance_officer_name' => $financeOfficerName,
            'validated_at' => $validatedAt->toIso8601String(),
            'status' => 'Pending Manager Approval',
            'message' => 'A payroll slip is awaiting final Manager approval.',
        ];

        foreach (User::query()->whereKey($managerIds)->get() as $managerAdmin) {
            $managerAdmin->notify(new PayrollAwaitingApproval($notificationData));
        }
    }

    private function notifyActiveFinanceOfficersOfManagerReturn(
        object $record,
        int $managerId,
        string $managerName,
        string $reason,
        Carbon $returnedAt,
    ): void {
        $activeColumn = Schema::hasColumn('users', 'is_active')
            ? 'is_active'
            : (Schema::hasColumn('users', 'active') ? 'active' : null);
        if ($activeColumn === null) {
            return;
        }

        $financeOfficerQuery = DB::table('users as users');
        if (Schema::hasColumn('users', 'role_id') && Schema::hasTable('roles')) {
            $financeOfficerQuery->join('roles', 'roles.id', '=', 'users.role_id')
                ->where('roles.code', 'finance_officer');
        } elseif (Schema::hasColumn('users', 'role')) {
            $financeOfficerQuery->where('users.role', 'finance_officer');
        } else {
            return;
        }

        $financeOfficerIds = $financeOfficerQuery
            ->where("users.{$activeColumn}", true)
            ->pluck('users.id');

        $notificationData = [
            'title' => 'Payroll Returned by Manager',
            'payroll_slip_id' => (int) $record->id,
            'slip_no' => (string) ($record->slip_no ?? $record->id),
            'beneficiary_name' => $record->beneficiary_name ?? null,
            'payroll_period' => $record->payroll_period ?? null,
            'manager_id' => $managerId,
            'manager_name' => $managerName,
            'reason' => $reason,
            'returned_at' => $returnedAt->toIso8601String(),
            'status' => 'Returned for Finance Review',
            'message' => 'A validated payroll was returned by Manager for Finance Officer re-review.',
        ];

        foreach (User::query()->whereKey($financeOfficerIds)->get() as $financeOfficer) {
            $financeOfficer->notify(new PayrollReturnedByManager($notificationData));
        }
    }

    /** @return Collection<int, object> */
    private function lockNotificationsForPayroll(string $notificationType, int $payrollSlipId): Collection
    {
        $query = DB::table('notifications')->where('type', $notificationType);

        if (DB::connection()->getDriverName() === 'pgsql') {
            $query->whereRaw("(data::jsonb ->> 'payroll_slip_id') = ?", [(string) $payrollSlipId]);
        } else {
            $query->whereJsonContains('data->payroll_slip_id', $payrollSlipId);
        }

        return $query->lockForUpdate()->get(['id', 'data', 'read_at']);
    }

    private function closePendingPayrollApprovalNotifications(
        int $payrollSlipId,
        string $status,
        string $actorName,
        Carbon $resolvedAt,
    ): void {
        if (! Schema::hasTable('notifications')) {
            return;
        }

        $pendingNotifications = $this->lockNotificationsForPayroll(PayrollAwaitingApproval::class, $payrollSlipId);

        foreach ($pendingNotifications as $notification) {
            $data = json_decode((string) $notification->data, true);
            if (! is_array($data) || ($data['status'] ?? null) !== 'Pending Manager Approval') {
                continue;
            }

            $data['title'] = match ($status) {
                'Approved' => 'Payroll Approval Completed',
                'Returned for Finance Review' => 'Payroll Returned for Finance Review',
                default => 'Payroll No Longer Awaiting Approval',
            };
            $data['status'] = $status;
            $data['resolved_by_name'] = $actorName;
            $data['resolved_at'] = $resolvedAt->toIso8601String();
            $data['message'] = match ($status) {
                'Approved' => "This payroll was approved by {$actorName}.",
                'Returned for Finance Review' => "This payroll was returned to Finance for review by {$actorName}.",
                default => "This payroll is no longer awaiting approval; it was {$status} by {$actorName}.",
            };

            DB::table('notifications')
                ->where('id', $notification->id)
                ->update([
                    'data' => json_encode($data, JSON_THROW_ON_ERROR),
                    'read_at' => $notification->read_at ?? $resolvedAt,
                    'updated_at' => $resolvedAt,
                ]);
        }
    }

    private function closePendingPayrollSubmissionNotifications(
        int $payrollSlipId,
        string $financeOfficerName,
        string $returnedAtIso,
        Carbon $returnedAt,
    ): void {
        if (! Schema::hasTable('notifications')) {
            return;
        }

        $pendingNotifications = $this->lockNotificationsForPayroll(PayrollSubmittedForValidation::class, $payrollSlipId);

        foreach ($pendingNotifications as $notification) {
            $data = json_decode((string) $notification->data, true);
            if (! is_array($data) || ($data['status'] ?? null) !== 'Submitted for Validation') {
                continue;
            }

            $data['title'] = 'Payroll No Longer Awaiting Validation';
            $data['status'] = 'Returned for Correction';
            $data['message'] = "This payroll was returned for correction by {$financeOfficerName}.";
            $data['returned_by_name'] = $financeOfficerName;
            $data['returned_at'] = $returnedAtIso;

            DB::table('notifications')
                ->where('id', $notification->id)
                ->update([
                    'data' => json_encode($data, JSON_THROW_ON_ERROR),
                    'read_at' => $notification->read_at ?? $returnedAt,
                    'updated_at' => $returnedAt,
                ]);
        }
    }

    private function closePayrollSubmissionNotificationsAfterValidation(
        int $payrollSlipId,
        string $financeOfficerName,
        Carbon $validatedAt,
    ): void {
        if (! Schema::hasTable('notifications')) {
            return;
        }

        foreach ($this->lockNotificationsForPayroll(PayrollSubmittedForValidation::class, $payrollSlipId) as $notification) {
            $data = json_decode((string) $notification->data, true);
            if (! is_array($data) || ($data['status'] ?? null) !== 'Submitted for Validation') {
                continue;
            }

            $data['title'] = 'Payroll No Longer Awaiting Validation';
            $data['status'] = 'Validated';
            $data['message'] = "This payroll was validated by {$financeOfficerName} and is awaiting Manager approval.";
            $data['validated_by_name'] = $financeOfficerName;
            $data['validated_at'] = $validatedAt->toIso8601String();

            DB::table('notifications')
                ->where('id', $notification->id)
                ->update([
                    'data' => json_encode($data, JSON_THROW_ON_ERROR),
                    'read_at' => $notification->read_at ?? $validatedAt,
                    'updated_at' => $validatedAt,
                ]);
        }
    }

    private function closePendingManagerReturnNotifications(
        int $payrollSlipId,
        string $status,
        string $financeOfficerName,
        Carbon $resolvedAt,
    ): void {
        if (! Schema::hasTable('notifications')) {
            return;
        }

        foreach ($this->lockNotificationsForPayroll(PayrollReturnedByManager::class, $payrollSlipId) as $notification) {
            $data = json_decode((string) $notification->data, true);
            if (! is_array($data) || ($data['status'] ?? null) !== 'Returned for Finance Review') {
                continue;
            }

            $data['title'] = $status === 'Validated'
                ? 'Payroll Revalidated by Finance'
                : 'Payroll Sent for Correction';
            $data['status'] = $status;
            $data['reviewed_by_name'] = $financeOfficerName;
            $data['reviewed_at'] = $resolvedAt->toIso8601String();
            $data['message'] = $status === 'Validated'
                ? "This payroll was revalidated by {$financeOfficerName} and sent back to Manager approval."
                : "This payroll was returned for correction by {$financeOfficerName}.";

            DB::table('notifications')
                ->where('id', $notification->id)
                ->update([
                    'data' => json_encode($data, JSON_THROW_ON_ERROR),
                    'read_at' => $notification->read_at ?? $resolvedAt,
                    'updated_at' => $resolvedAt,
                ]);
        }
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        return DB::transaction(function () use ($id, $payload): JsonResponse {
            $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
            abort_if(! $current, 404, 'Payroll slip not found.');
            abort_if(($current->validation_status ?? 'Draft') !== 'Draft', 422, 'Only draft payroll slips can be deleted.');

            if (Schema::hasTable('payroll_slip_production_sources')
                && Schema::hasTable('payroll_source_pricing_snapshots')) {
                $allocationIds = DB::table('payroll_slip_production_sources')
                    ->where('payroll_slip_id', $id)
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->pluck('id');

                $hasPricingSnapshots = $allocationIds->isNotEmpty()
                    && DB::table('payroll_source_pricing_snapshots')
                        ->whereIn('payroll_slip_production_source_id', $allocationIds->all())
                        ->exists();

                abort_if(
                    $hasPricingSnapshots,
                    409,
                    'This Draft has saved pricing snapshots and cannot be permanently deleted.',
                );
            }

            DB::table('payroll_slips')->where('id', $id)->delete();
            $this->recordAudit(
                $payload['user_id'] ?? null,
                $payload['user_name'] ?? null,
                'Deleted',
                "Deleted payroll slip {$current->slip_no}",
            );

            return response()->json(['ok' => true]);
        });
    }

    public function validateSlip(
        Request $request,
        int $id,
        PayrollSourcePricingService $sourcePricingService,
        PerHarvestPricingCalculator $pricingCalculator,
        PayrollSettlementService $settlementService,
        PayrollSourceCorrectionWorkflow $sourceCorrectionWorkflow,
    ): JsonResponse {
        $assessment = $this->validatedFinanceAssessment($request, returning: false);
        $payload = $assessment['payload'];
        $financeOfficer = $request->user();
        abort_unless($financeOfficer, 401, 'Authentication is required.');
        $financeOfficerId = (int) $financeOfficer->getAuthIdentifier();
        $financeOfficerName = (string) ($financeOfficer->getAttribute('full_name') ?? $financeOfficer->getAttribute('name') ?? 'Finance Officer');

        $record = DB::transaction(function () use ($id, $payload, $assessment, $financeOfficerId, $financeOfficerName, $sourcePricingService, $pricingCalculator, $settlementService, $sourceCorrectionWorkflow): object {
            $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
            abort_if(! $current, 404, 'Payroll slip not found.');
            abort_if(($current->validation_status ?? '') !== 'Submitted for Validation', 422, 'Only payroll slips submitted for validation can be validated.');

            $credits = $this->outstandingCreditTransactions((int) $current->beneficiary_id, lockForUpdate: true);
            $this->assertPayrollProductionAndFinancialsMatch($current, $credits, $sourcePricingService, $pricingCalculator, $settlementService);
            $this->storeFinanceAssessment(
                $id,
                $assessment['items'],
                $financeOfficerId,
                'validated',
                $assessment['overall_result'],
            );
            $sourceCorrectionWorkflow->markPendingRequestsVerified($id);

            $validatedAt = now();
            DB::table('payroll_slips')->where('id', $id)->update([
                'validation_status' => 'Validated',
                'approval_status' => 'Pending Manager Approval',
                'validated_by' => $financeOfficerId,
                'validated_at' => $validatedAt,
            ]);

            $record = $this->findSlip($id);
            $this->recordAudit($financeOfficerId, $financeOfficerName, 'Validated', $payload['remarks'] ?? "Validated payroll slip {$record->slip_no}");
            $this->closePayrollSubmissionNotificationsAfterValidation($id, $financeOfficerName, $validatedAt);
            $this->closePendingManagerReturnNotifications($id, 'Validated', $financeOfficerName, $validatedAt);
            $this->closePendingPayrollApprovalNotifications($id, 'Replaced by revalidation', $financeOfficerName, $validatedAt);
            $this->notifyActiveManagerAdminsOfValidatedPayroll($record, $financeOfficerId, $financeOfficerName, $validatedAt);

            return $record;
        });

        return response()->json($record);
    }

    public function returnForCorrection(Request $request, int $id, PayrollSourceCorrectionWorkflow $sourceCorrectionWorkflow): JsonResponse
    {
        $assessment = $this->validatedFinanceAssessment($request, returning: true);
        $payload = $assessment['payload'];
        $financeOfficer = $request->user();
        abort_unless($financeOfficer, 401, 'Authentication is required.');
        $financeOfficerId = (int) $financeOfficer->getAuthIdentifier();
        $financeOfficerName = $financeOfficer->getAttribute('full_name') ?? $financeOfficer->getAttribute('name');

        try {
            $record = DB::transaction(function () use ($id, $payload, $assessment, $financeOfficerId, $financeOfficerName, $sourceCorrectionWorkflow): object {
                $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
                abort_if(! $current, 404, 'Payroll slip not found.');
                abort_unless(($current->validation_status ?? '') === 'Submitted for Validation', 422, 'Only submitted payroll slips can be returned for correction.');
                abort_if(($current->approval_status ?? '') === 'Approved', 422, 'Approved payroll slips cannot be returned.');

                $payrollPersonnel = isset($current->prepared_by)
                    ? User::query()->find($current->prepared_by)
                    : null;
                abort_unless(
                    $payrollPersonnel,
                    409,
                    'The Payroll Personnel account responsible for this payroll could not be found. It was not returned for correction.',
                );

                $this->storeFinanceAssessment(
                    $id,
                    $assessment['items'],
                    $financeOfficerId,
                    'returned',
                    $assessment['overall_result'],
                );
                $productionDiscrepancy = $assessment['items']['production'] ?? null;
                if (($productionDiscrepancy['result'] ?? null) === 'Not Matched') {
                    $batch = DB::table('payroll_finance_assessment_batches')
                        ->where('payroll_slip_id', $id)
                        ->orderByDesc('id')
                        ->first(['id']);
                    $productionAssessment = $batch === null ? null : DB::table('payroll_finance_assessments')
                        ->where('assessment_batch_id', $batch->id)
                        ->where('assessment_key', 'production')
                        ->where('result', 'Not Matched')
                        ->first(['id']);
                    abort_unless($batch && $productionAssessment, 503, 'Production correction tracking could not be attached to this Finance assessment.');
                    $sourceCorrectionWorkflow->createRequestsForAssessment(
                        $id,
                        (int) $batch->id,
                        (int) $productionAssessment->id,
                        $productionDiscrepancy['source_records'],
                        (string) $productionDiscrepancy['reason'],
                        (int) $current->prepared_by,
                        $financeOfficerId,
                        (string) ($financeOfficerName ?: 'Finance Officer'),
                    );
                }
                $returnUserId = $financeOfficerId;
                $returnedAt = now();
                $returnValues = [
                    'validation_status' => 'Returned for Correction',
                    'approval_status' => 'Pending Approval',
                    'validated_by' => $returnUserId,
                    'validated_at' => $returnedAt,
                ];

                $this->putIfColumn($returnValues, 'return_category', $assessment['return_category']);
                $this->putIfColumn($returnValues, 'return_reason', $assessment['return_reason']);
                $this->putIfColumn($returnValues, 'return_remarks', $payload['remarks'] ?? null);
                $this->putIfColumn($returnValues, 'returned_by', $returnUserId);
                $this->putIfColumn($returnValues, 'returned_at', $returnedAt);

                DB::table('payroll_slips')->where('id', $id)->update($returnValues);

                $updatedRecord = $this->findSlip($id);
                $details = "{$assessment['return_category']}: {$assessment['return_reason']}";
                if (! empty($payload['remarks'])) {
                    $details .= " Remarks: {$payload['remarks']}";
                }
                $this->recordAudit($financeOfficerId, $financeOfficerName, 'Returned', "Returned payroll slip {$updatedRecord->slip_no} - {$details}");

                $returnedAtIso = $returnedAt->toIso8601String();
                $this->closePendingPayrollSubmissionNotifications(
                    $id,
                    (string) ($financeOfficerName ?: 'Finance Officer'),
                    $returnedAtIso,
                    $returnedAt,
                );
                $this->closePendingManagerReturnNotifications(
                    $id,
                    'Returned for Correction',
                    (string) ($financeOfficerName ?: 'Finance Officer'),
                    $returnedAt,
                );
                $correctionAreaCount = collect($assessment['items'])
                    ->filter(static fn (array $item): bool => $item['result'] === 'Not Matched')
                    ->count();
                $payrollPersonnel->notify(new PayrollReturnedForCorrection([
                    'title' => 'Payroll Returned for Correction',
                    'payroll_slip_id' => $id,
                    'slip_no' => (string) ($updatedRecord->slip_no ?? $id),
                    'beneficiary_name' => (string) ($updatedRecord->beneficiary_name ?? 'Beneficiary unavailable'),
                    'correction_area_count' => $correctionAreaCount,
                    'finance_officer_id' => $financeOfficerId,
                    'finance_officer_name' => (string) ($financeOfficerName ?: 'Finance Officer'),
                    'returned_at' => $returnedAtIso,
                    'status' => 'Returned for Correction',
                    'message' => 'This payroll was returned for correction.',
                ]));

                return $updatedRecord;
            });
        } catch (QueryException $exception) {
            Log::error('Payroll return for correction failed because of a database error.', [
                'payroll_slip_id' => $id,
                'finance_officer_id' => $financeOfficerId,
                'exception' => $exception,
            ]);

            return response()->json([
                'message' => 'The payroll could not be returned right now. Please try again or contact an administrator if the problem continues.',
            ], 500);
        }

        return response()->json($record);
    }

    public function approveByManager(
        Request $request,
        int $id,
        PayrollSourcePricingService $sourcePricingService,
        PerHarvestPricingCalculator $pricingCalculator,
        PayrollSettlementService $settlementService,
        PayrollDemoApprovalPolicy $demoApprovalPolicy,
    ): JsonResponse {
        $payload = $request->validate([
            'remarks' => ['nullable', 'string'],
        ]);
        $approver = $request->user();
        abort_unless($approver, 401, 'Authentication is required.');
        $approvedBy = (int) $approver->getAuthIdentifier();
        $approvedByName = $approver->getAttribute('full_name') ?? $approver->getAttribute('name');

        $record = DB::transaction(function () use ($id, $payload, $approvedBy, $approvedByName, $sourcePricingService, $pricingCalculator, $settlementService, $demoApprovalPolicy): object {
            $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
            abort_if(! $current, 404, 'Payroll slip not found.');
            abort_if(($current->validation_status ?? '') !== 'Validated', 422, 'Only Finance-validated payroll slips can be approved.');
            abort_if(($current->approval_status ?? '') === 'Approved', 422, 'Payroll slip is already approved.');
            $isProvisionalSettlement = ($current->pricing_calculation_rule_id ?? null) === PayrollSettlementService::PROVISIONAL_RULE_ID;
            $isDemoEnvironmentAuthorized = $demoApprovalPolicy->isAuthorizedForCurrentConnection();
            $isDemoApprovalAuthorized = $isProvisionalSettlement && $isDemoEnvironmentAuthorized;
            abort_if(
                $isProvisionalSettlement
                    && ! $isDemoApprovalAuthorized,
                409,
                'This USD payroll uses a provisional rounding rule. Manager approval is blocked until DARBCO approves the settlement policy.',
            );
            $netAmount = BigDecimal::of((string) ($current->net_amount ?? $current->net_income ?? '0.00'));
            $isCalculationReviewOnly = $netAmount->compareTo(0) < 0 && $isDemoEnvironmentAuthorized;
            abort_if(
                $netAmount->compareTo(0) < 0 && ! $isDemoEnvironmentAuthorized,
                409,
                'Negative-net payroll approval is available only for calculation review in the authorized test environment.',
            );
            abort_if(! Schema::hasColumn('credit_deductions', 'payroll_slip_id'), 503, 'Credit deduction tracking is not available. Apply the payroll credit ledger migration before approving payroll.');
            abort_if(DB::table('credit_deductions')->where('payroll_slip_id', $id)->exists(), 409, 'Credit deductions have already been posted for this payroll slip.');
            abort_if(
                ! Schema::hasTable('payroll_slip_production_sources')
                    || ! Schema::hasColumn('payroll_slip_production_sources', 'settled_at')
                    || ! Schema::hasColumn('payroll_slip_production_sources', 'settled_by'),
                503,
                'Production settlement tracking is unavailable. Apply the production settlement migration before approving payroll.',
            );

            $credits = $this->outstandingCreditTransactions((int) $current->beneficiary_id, lockForUpdate: true);
            $this->assertPayrollProductionAndFinancialsMatch($current, $credits, $sourcePricingService, $pricingCalculator, $settlementService);
            $this->assertLatestFinanceAssessmentMatched($id);

            $postedAt = now();
            $postedCents = 0;

            if (! $isCalculationReviewOnly) {
                foreach ($credits as $credit) {
                    $remainingCents = $this->moneyToCents($credit->remaining_balance);
                    if ($remainingCents <= 0) {
                        continue;
                    }

                    $updated = DB::table('credit_transactions')
                        ->where('id', $credit->id)
                        ->where('remaining_balance', '>', 0)
                        ->update([
                            'remaining_balance' => '0.00',
                            'status' => 'Fully Deducted',
                            'updated_at' => $postedAt,
                        ]);
                    abort_if($updated !== 1, 409, 'A beneficiary credit balance changed during approval. No payroll or credit changes were saved.');

                    DB::table('credit_deductions')->insert([
                        'credit_transaction_id' => $credit->id,
                        'payroll_slip_id' => $id,
                        'payroll_batch' => (string) ($current->batch_id ?? $current->slip_no),
                        'amount' => $this->centsToMoney($remainingCents),
                        'deduction_date' => $postedAt->toDateString(),
                        'recorded_by_name' => $approvedByName,
                        'recorded_by' => $approvedBy,
                        'created_at' => $postedAt,
                        'updated_at' => $postedAt,
                    ]);

                    $postedCents += $remainingCents;
                }

                $this->markProductionSourcesSettled($current, $approvedBy, $postedAt);
            }

            DB::table('payroll_slips')->where('id', $id)->update([
                'approval_status' => 'Approved',
                'approved_by' => $approvedBy,
                'approved_at' => $postedAt,
            ]);

            $record = $this->findSlip($id);
            if ($isDemoEnvironmentAuthorized && ($isProvisionalSettlement || $isCalculationReviewOnly)) {
                $record->approval_context = $isCalculationReviewOnly
                    ? 'capstone_demo_calculation_review_only'
                    : 'capstone_demo_only';
                $record->calculation_approval_only = $isCalculationReviewOnly;
                if ($isCalculationReviewOnly) {
                    $record->financial_settlement_status = 'not_settled';
                    $record->remaining_outstanding_credit_balance = $settlementService->sumMoneyAmounts(
                        $credits->pluck('remaining_balance')->all(),
                        'Outstanding material credit balance',
                    );
                }
                $this->recordDemoApprovalAudit(
                    $approvedBy,
                    $approvedByName,
                    $demoApprovalPolicy->approvalAuditDescription(
                        (string) $record->slip_no,
                        $payload['remarks'] ?? null,
                        demoOnly: true,
                        calculationReviewOnly: $isCalculationReviewOnly,
                    ),
                );
            } else {
                $this->recordAudit($approvedBy, $approvedByName, 'Approved', $payload['remarks'] ?? "Approved payroll slip {$record->slip_no}");
            }
            if ($postedCents > 0) {
                $this->recordAudit(
                    $approvedBy,
                    $approvedByName,
                    'Credit Deduction Posted',
                    "Posted {$this->centsToMoney($postedCents)} in full beneficiary credit deductions across {$credits->count()} credit transaction(s) for payroll slip {$record->slip_no}.",
                );
            }

            $this->closePendingPayrollApprovalNotifications($id, 'Approved', (string) ($approvedByName ?: 'Manager/Admin'), $postedAt);

            return $record;
        });

        return response()->json($record);
    }

    private function recordDemoApprovalAudit(int $userId, ?string $userName, string $description): void
    {
        abort_unless(
            Schema::hasTable('audit_logs')
                && Schema::hasColumn('audit_logs', 'module')
                && Schema::hasColumn('audit_logs', 'action')
                && (Schema::hasColumn('audit_logs', 'description') || Schema::hasColumn('audit_logs', 'details')),
            503,
            'Capstone demo approval requires an available audit trail. No payroll or credit changes were saved.',
        );

        $values = [
            'module' => 'Payroll',
            'action' => 'Approved',
        ];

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
        if (Schema::hasColumn('audit_logs', 'logged_at')) {
            $values['logged_at'] = now();
        }
        if (Schema::hasColumn('audit_logs', 'created_at')) {
            $values['created_at'] = now();
        }
        if (Schema::hasColumn('audit_logs', 'updated_at')) {
            $values['updated_at'] = now();
        }

        DB::table('audit_logs')->insert($values);
    }

    public function returnByManager(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'reason' => ['required', 'string'],
            'remarks' => ['nullable', 'string'],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        $manager = $request->user();
        abort_unless($manager, 401, 'Authentication is required.');
        $managerName = (string) ($manager->getAttribute('full_name') ?? $manager->getAttribute('name') ?? 'Manager/Admin');
        $managerId = (int) $manager->getAuthIdentifier();
        try {
            $record = DB::transaction(function () use ($id, $payload, $managerId, $managerName): object {
                $current = DB::table('payroll_slips')->where('id', $id)->lockForUpdate()->first();
                abort_if(! $current, 404, 'Payroll slip not found.');
                abort_unless(($current->validation_status ?? '') === 'Validated', 422, 'Only Finance-validated payroll slips can be returned by Manager.');
                abort_if(($current->approval_status ?? '') === 'Approved', 422, 'Approved payroll slips cannot be returned.');

                $returnedAt = now();
                $returnValues = [
                    'validation_status' => 'Submitted for Validation',
                    'approval_status' => 'Pending Approval',
                    'validated_by' => null,
                    'validated_at' => null,
                    'approved_by' => null,
                    'approved_at' => null,
                ];

                $this->putIfColumn($returnValues, 'return_category', 'Manager Review');
                $this->putIfColumn($returnValues, 'return_reason', $payload['reason']);
                $this->putIfColumn($returnValues, 'return_remarks', $payload['remarks'] ?? null);
                $this->putIfColumn($returnValues, 'returned_by', $managerId);
                $this->putIfColumn($returnValues, 'returned_at', $returnedAt);

                DB::table('payroll_slips')->where('id', $id)->update($returnValues);

                $updatedRecord = $this->findSlip($id);
                $details = $payload['reason'];
                if (! empty($payload['remarks'])) {
                    $details .= " Remarks: {$payload['remarks']}";
                }
                $this->recordAudit($managerId, $managerName, 'Returned', "Manager returned payroll slip {$updatedRecord->slip_no} to Finance for re-review - {$details}");
                $this->closePendingPayrollApprovalNotifications($id, 'Returned for Finance Review', $managerName, $returnedAt);
                $this->notifyActiveFinanceOfficersOfManagerReturn(
                    $updatedRecord,
                    $managerId,
                    $managerName,
                    (string) $payload['reason'],
                    $returnedAt,
                );

                return $updatedRecord;
            });
        } catch (QueryException $exception) {
            Log::error('Manager payroll return transaction failed.', [
                'payroll_slip_id' => $id,
                'manager_id' => $managerId,
                'exception' => $exception,
            ]);

            return response()->json([
                'message' => 'Unable to return this payroll right now. Please try again. If the problem continues, contact support.',
            ], 500);
        }

        return response()->json($record);
    }

    private function calculatePayrollPayload(
        array $payload,
        bool $lockProductionSources = false,
        ?int $currentPayrollSlipId = null,
        ?array $requiredProductionSources = null,
    ): array {
        if (! Schema::hasTable('payroll_slip_production_sources')) {
            abort(503, 'Payroll production source tracking is unavailable. Apply the payroll production sources migration before preparing payroll.');
        }

        foreach (array_keys(self::PRODUCTION_CATEGORY_SOURCE_FIELDS) as $category) {
            if (! Schema::hasColumn('payroll_slips', "{$category}_price")) {
                abort(503, 'Seven-rate payroll pricing is unavailable. Apply the payroll category-rate migration before preparing payroll.');
            }
        }

        $production = $this->productionSourceSummary(
            (int) $payload['beneficiary_id'],
            $payload['payroll_period'],
            $payload['production_sources'],
            $lockProductionSources,
            $currentPayrollSlipId,
            $requiredProductionSources,
        );

        foreach ([
            'class_a_boxes' => $production['class_a_boxes'],
            'class_b_boxes' => $production['class_b_boxes'],
            'special_boxes' => $production['special_boxes'],
        ] as $field => $expected) {
            if (array_key_exists($field, $payload) && (int) $payload[$field] !== $expected) {
                $this->rejectPayrollMismatch($field, 'The submitted production quantity does not match the selected source records. Refresh the production details and try again.');
            }

            $payload[$field] = $expected;
        }

        foreach (self::PRODUCTION_CATEGORY_SOURCE_FIELDS as $category => $_sourceFields) {
            if (array_key_exists($category, $payload) && (int) $payload[$category] !== $production[$category]) {
                $this->rejectPayrollMismatch($category, 'The submitted category quantity does not match the linked Production Clerk records. Refresh the production details and try again.');
            }
        }

        $payload['production_sources'] = $production['references'];
        $payload['harvest_date'] = $production['harvest_date'];

        $grossCents = 0;
        foreach (self::PRODUCTION_CATEGORY_SOURCE_FIELDS as $category => $_sourceFields) {
            $grossCents += $production[$category] * $this->moneyToCents($payload["{$category}_price"]);
        }
        $grossCents += $production['special_boxes'] * $this->moneyToCents($payload['special_price']);
        $grossAmount = $this->centsToMoney($grossCents);
        $this->assertClientMoneyMatches($payload, 'gross_amount', $grossAmount);

        $creditCents = $this->totalOutstandingCents($this->outstandingCreditTransactions((int) $payload['beneficiary_id'], lockForUpdate: $lockProductionSources));
        $creditAmount = $this->centsToMoney($creditCents);
        $this->assertClientMoneyMatches($payload, 'credit_deduction', $creditAmount);
        $this->assertClientMoneyMatches($payload, 'material_deduction', $creditAmount);

        $otherDeductionsCents = $this->moneyToCents($payload['other_deductions'] ?? 0);
        if (array_key_exists('other_deduction_items', $payload)) {
            $itemTotalCents = collect($payload['other_deduction_items'] ?? [])
                ->sum(fn (array $item): int => $this->moneyToCents($item['amount'] ?? 0));
            if (array_key_exists('other_deductions', $payload) && $otherDeductionsCents !== $itemTotalCents) {
                $this->rejectPayrollMismatch('other_deductions', 'The other deductions total does not match its itemized deductions.');
            }
            $otherDeductionsCents = $itemTotalCents;
        }

        $totalDeductionsCents = $creditCents
            + $this->moneyToCents($payload['previous_balance'] ?? 0)
            + $this->moneyToCents($payload['labor_cost'] ?? 0)
            + $otherDeductionsCents;
        $totalDeductions = $this->centsToMoney($totalDeductionsCents);
        $netAmount = $this->centsToMoney($grossCents - $totalDeductionsCents);
        $this->assertClientMoneyMatches($payload, 'total_deductions', $totalDeductions);
        $this->assertClientMoneyMatches($payload, 'net_amount', $netAmount);

        $payload['gross_amount'] = $grossAmount;
        $payload['credit_deduction'] = $creditAmount;
        $payload['material_deduction'] = $creditAmount;
        $payload['other_deductions'] = $this->centsToMoney($otherDeductionsCents);
        $payload['total_deductions'] = $totalDeductions;
        $payload['net_amount'] = $netAmount;

        return $payload;
    }

    /**
     * Calculate a Manager-rate payroll exclusively from server-resolved source pricing.
     *
     * @param  array<string, mixed>  $payload
     * @param  array<int, array{source_table: string, id: int}>|null  $requiredProductionSources
     * @return array<string, mixed>
     */
    private function calculateManagerPayrollPayload(
        array $payload,
        PayrollSourcePricingService $sourcePricingService,
        PayrollSettlementService $settlementService,
        bool $lockProductionSources = false,
        ?int $currentPayrollSlipId = null,
        ?object $currentPayrollSlip = null,
        ?array $requiredProductionSources = null,
        bool $allowNewProductionSources = false,
        ?string $expectedEligibilityFingerprint = null,
    ): array {
        if (! Schema::hasTable('payroll_slip_production_sources')
            || ! Schema::hasTable('payroll_source_pricing_snapshots')
            || ! Schema::hasTable('payroll_box_rate_versions')
            || ! Schema::hasColumn('payroll_slips', 'pricing_calculation_rule_id')
            || ! Schema::hasColumn('payroll_slips', 'exact_gross_php')
            || ! Schema::hasColumn('payroll_slips', 'gross_rounding_adjustment_php')) {
            abort(503, 'Manager-controlled payroll pricing is unavailable until the Box Rate Version and source snapshot migrations are deployed.');
        }

        $production = $this->productionSourceSummary(
            (int) $payload['beneficiary_id'],
            $payload['payroll_period'],
            $payload['production_sources'],
            $lockProductionSources,
            $currentPayrollSlipId,
            $requiredProductionSources,
            allowNewProductionSources: $allowNewProductionSources,
        );

        foreach ([
            'class_a_boxes' => $production['class_a_boxes'],
            'class_b_boxes' => $production['class_b_boxes'],
            'special_boxes' => $production['special_boxes'],
        ] as $field => $expected) {
            if (array_key_exists($field, $payload) && (int) $payload[$field] !== $expected) {
                $this->rejectPayrollMismatch($field, 'The submitted production quantity does not match the selected source records. Refresh the production details and try again.');
            }

            $payload[$field] = $expected;
        }

        foreach (self::PRODUCTION_CATEGORY_SOURCE_FIELDS as $category => $_sourceFields) {
            if (array_key_exists($category, $payload) && (int) $payload[$category] !== $production[$category]) {
                $this->rejectPayrollMismatch($category, 'The submitted category quantity does not match the linked Production Clerk records. Refresh the production details and try again.');
            }
        }

        $payload['production_sources'] = $production['references'];
        $payload['harvest_date'] = $production['harvest_date'];
        $pricedSources = $sourcePricingService->priceSources(
            $production['source_details'],
            $currentPayrollSlipId,
            requireSavedSnapshots: $currentPayrollSlipId !== null,
        );
        $this->assertPricingSourcesMatchProduction($pricedSources, $production['source_details']);

        $credits = $this->outstandingCreditTransactions((int) $payload['beneficiary_id'], lockForUpdate: $lockProductionSources);
        if ($expectedEligibilityFingerprint !== null) {
            $this->assertEligibilityFingerprintMatches(
                $expectedEligibilityFingerprint,
                (int) $payload['beneficiary_id'],
                (string) $payload['payroll_period'],
                $production['source_details'],
                $credits,
            );
        }
        $creditAmount = $settlementService->sumMoneyAmounts($credits->pluck('remaining_balance')->all(), 'Material credit deduction');
        $otherDeductions = $settlementService->sumMoneyAmounts(
            array_column($payload['other_deduction_items'] ?? [], 'amount'),
            'Other deductions',
        );
        $submittedOtherDeductions = $settlementService->sumMoneyAmounts(
            [$payload['other_deductions'] ?? '0.00'],
            'Other deductions',
        );
        if (empty($payload['other_deduction_items'])
            && $submittedOtherDeductions !== '0.00') {
            $this->rejectPayrollMismatch('other_deductions', 'Enter authorized deductions as itemized amounts before saving this payroll.');
        }

        $previousBalance = $currentPayrollSlip?->previous_balance ?? $payload['previous_balance'] ?? '0.00';
        if ($currentPayrollSlip === null
            && $settlementService->sumMoneyAmounts([$previousBalance], 'Previous balance') !== '0.00') {
            $this->rejectPayrollMismatch('previous_balance', 'Previous unpaid balance must be zero for a new payroll slip.');
        }

        $settlement = $settlementService->settle(
            array_column($pricedSources, 'source_gross_php_exact'),
            $creditAmount,
            $previousBalance,
            $payload['labor_cost'] ?? '0.00',
            $otherDeductions,
        );

        $payload['pricing_calculation_rule_id'] = PayrollSettlementService::PROVISIONAL_RULE_ID;
        $payload['exact_gross_php'] = $settlement['exact_gross_php'];
        $payload['gross_rounding_adjustment_php'] = $settlement['gross_rounding_adjustment_php'];
        $payload['gross_amount'] = $settlement['gross_php'];
        $payload['credit_deduction'] = $settlement['credit_deduction_php'];
        $payload['material_deduction'] = $settlement['credit_deduction_php'];
        $payload['previous_balance'] = $settlement['previous_balance_php'];
        $payload['labor_cost'] = $settlement['labor_cost_php'];
        $payload['other_deductions'] = $settlement['other_deductions_php'];
        $payload['total_deductions'] = $settlement['total_deductions_php'];
        $payload['net_amount'] = $settlement['net_php'];
        $payload['pricing_sources'] = $pricedSources;

        return $payload;
    }

    /**
     * A saved pricing snapshot is valid only for the exact source identity, business date, and quantities it captured.
     *
     * @param  array<int, array<string, mixed>>  $pricedSources
     * @param  array<int, array<string, mixed>>  $sourceDetails
     */
    private function assertPricingSourcesMatchProduction(array $pricedSources, array $sourceDetails): void
    {
        $liveSources = collect($sourceDetails)->keyBy(
            static fn (array $source): string => $source['source_table'].':'.$source['source_record_id'],
        );

        foreach ($pricedSources as $pricedSource) {
            $sourceKey = $pricedSource['source_table'].':'.$pricedSource['source_record_id'];
            $liveSource = $liveSources->get($sourceKey);
            if (! $liveSource || $pricedSource['production_date'] !== $liveSource['production_date']) {
                $this->rejectPayrollMismatch('pricing_snapshots', 'A production source date changed after its immutable pricing snapshot was saved. This payroll cannot be repriced during an ordinary edit.');
            }

            foreach ($pricedSource['categories'] as $category => $calculation) {
                if ((int) $calculation['quantity'] !== (int) $liveSource['quantities'][$category]) {
                    $this->rejectPayrollMismatch('pricing_snapshots', 'A production source quantity changed after its immutable pricing snapshot was saved. This payroll cannot be repriced during an ordinary edit.');
                }
            }
        }
    }

    /**
     * @param  array<int, array{source_table: string, id: int}>  $sources
     * @return array{references: array<int, array{source_table: string, source_record_id: int}>, class_a_big_hands: int, class_a_small_hands: int, class_a_cps: int, class_b_big_hands: int, class_b_small_hands: int, class_b_cps: int, class_a_boxes: int, class_b_boxes: int, special_boxes: int, harvest_date: string}
     */
    private function productionSourceSummary(
        int $beneficiaryId,
        string $payrollPeriod,
        array $sources,
        bool $lockForUpdate = false,
        ?int $currentPayrollSlipId = null,
        ?array $requiredProductionSources = null,
        bool $allowNewProductionSources = false,
    ): array {
        $period = $this->payrollPeriodDateRange($payrollPeriod);
        if ($period === null) {
            $this->rejectPayrollMismatch('payroll_period', 'Use a valid payroll period such as November 16-30, 2026.');
        }

        $references = [];
        $seenSources = [];
        $categoryBoxes = array_fill_keys(array_keys(self::PRODUCTION_CATEGORY_SOURCE_FIELDS), 0);
        $specialBoxes = 0;
        $dates = [];
        $sourceDetails = [];

        if ($lockForUpdate) {
            $this->lockProductionSourceRows($sources);
        }

        foreach ($sources as $index => $source) {
            $table = (string) ($source['source_table'] ?? '');
            $sourceId = (int) ($source['id'] ?? 0);
            $sourceKey = $table.':'.$sourceId;
            if (isset($seenSources[$sourceKey])) {
                $this->rejectPayrollMismatch("production_sources.{$index}", 'A production source record can only be included once.');
            }
            $seenSources[$sourceKey] = true;

            if (! in_array($table, ['production_records', 'production_box_records'], true)
                || ! Schema::hasTable($table)
                || ! Schema::hasColumn($table, 'beneficiary_id')) {
                $this->rejectPayrollMismatch("production_sources.{$index}", 'The selected production source is unavailable. Refresh the production details and try again.');
            }

            $sourceRecord = DB::table($table)->where('id', $sourceId)->first();
            if (! $sourceRecord || (int) $sourceRecord->beneficiary_id !== $beneficiaryId) {
                $this->rejectPayrollMismatch("production_sources.{$index}", 'A selected production record does not belong to the registered payroll beneficiary.');
            }

            $existingAllocation = DB::table('payroll_slip_production_sources')
                ->where('source_table', $table)
                ->where('source_record_id', $sourceId)
                ->when(
                    $currentPayrollSlipId !== null,
                    static fn ($query) => $query->where('payroll_slip_id', '<>', $currentPayrollSlipId),
                )
                ->exists();
            if ($existingAllocation) {
                $this->rejectPayrollMismatch("production_sources.{$index}", 'This production source is already allocated to another payroll slip.');
            }

            $date = $table === 'production_records'
                ? ($sourceRecord->harvest_date ?? $sourceRecord->packing_date ?? null)
                : ($sourceRecord->production_date ?? null);
            $date = $date === null ? '' : substr((string) $date, 0, 10);
            if ($date === '' || $date < $period['start'] || $date > $period['end']) {
                $this->rejectPayrollMismatch("production_sources.{$index}", 'A selected production record falls outside the selected payroll period.');
            }
            $dates[] = $date;

            $sourceQuantities = [];
            foreach (self::PRODUCTION_CATEGORY_SOURCE_FIELDS as $category => $sourceFields) {
                $sourceQuantities[$category] = $this->productionQuantity($table, $sourceRecord, $sourceFields);
                $categoryBoxes[$category] += $sourceQuantities[$category];
            }
            $sourceQuantities['special_product'] = $this->productionQuantity($table, $sourceRecord, ['special_total', 'special_product']);
            $specialBoxes += $sourceQuantities['special_product'];

            $sourceReference = (string) ($sourceRecord->record_no
                ?? $sourceRecord->production_no
                ?? $sourceRecord->reference_no
                ?? $sourceId);

            $references[] = [
                'source_table' => $table,
                'source_record_id' => $sourceId,
            ];
            $sourceDetails[] = [
                'source_table' => $table,
                'source_record_id' => $sourceId,
                'source_reference' => $sourceReference,
                'production_date' => $date,
                'quantities' => $sourceQuantities,
            ];
        }

        if ($references === []) {
            $this->rejectPayrollMismatch('production_sources', 'Select at least one registered production record for this beneficiary and payroll period.');
        }

        $providedSourceKeys = $this->productionSourceKeys($references);
        if ($requiredProductionSources !== null) {
            $requiredSourceKeys = $this->productionSourceKeys($requiredProductionSources);
            $expectedSourceKeys = $requiredSourceKeys;
            if ($allowNewProductionSources) {
                $expectedSourceKeys = array_merge($requiredSourceKeys, $this->productionSourceKeysForPeriod($beneficiaryId, $period));
            }
            sort($expectedSourceKeys);
            if ($providedSourceKeys !== $expectedSourceKeys) {
                if ($allowNewProductionSources) {
                    abort(409, 'Eligible production records changed after the preview. Refresh and review the updated payroll before saving or submitting.');
                }

                $this->rejectPayrollMismatch('production_sources', 'A payroll slip must retain its existing production source allocations.');
            }
        } elseif ($currentPayrollSlipId === null) {
            $expectedSourceKeys = $this->productionSourceKeysForPeriod($beneficiaryId, $period);
            if ($providedSourceKeys !== $expectedSourceKeys) {
                $this->rejectPayrollMismatch('production_sources', 'Production source references must include all currently unallocated records for this beneficiary and payroll period. Refresh the production details and try again.');
            }
        }

        sort($dates);

        $classABoxes = $categoryBoxes['class_a_big_hands'] + $categoryBoxes['class_a_small_hands'] + $categoryBoxes['class_a_cps'];
        $classBBoxes = $categoryBoxes['class_b_big_hands'] + $categoryBoxes['class_b_small_hands'] + $categoryBoxes['class_b_cps'];

        return [
            'references' => $references,
            'source_details' => $sourceDetails,
            ...$categoryBoxes,
            'class_a_boxes' => $classABoxes,
            'class_b_boxes' => $classBBoxes,
            'special_boxes' => $specialBoxes,
            'harvest_date' => $dates[0],
        ];
    }

    /** @param array{start: string, end: string} $period
     * @return array<int, string>
     */
    private function productionSourceKeysForPeriod(int $beneficiaryId, array $period): array
    {
        $sourceKeys = [];
        foreach (['production_records', 'production_box_records'] as $table) {
            if (! Schema::hasTable($table) || ! Schema::hasColumn($table, 'beneficiary_id')) {
                continue;
            }

            $query = DB::table($table)->where('beneficiary_id', $beneficiaryId);
            if ($table === 'production_box_records' && Schema::hasColumn($table, 'production_date')) {
                $query->whereBetween('production_date', [$period['start'], $period['end']]);
            } else {
                $hasHarvestDate = Schema::hasColumn($table, 'harvest_date');
                $hasPackingDate = Schema::hasColumn($table, 'packing_date');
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

            $recordIds = $query->pluck('id')->map(static fn (mixed $id): int => (int) $id)->all();
            if ($recordIds === []) {
                continue;
            }

            $allocatedIds = DB::table('payroll_slip_production_sources')
                ->where('source_table', $table)
                ->whereIn('source_record_id', $recordIds)
                ->pluck('source_record_id')
                ->map(static fn (mixed $id): int => (int) $id)
                ->all();
            $allocatedIdLookup = array_fill_keys($allocatedIds, true);

            foreach ($recordIds as $recordId) {
                if (! isset($allocatedIdLookup[$recordId])) {
                    $sourceKeys[] = $table.':'.$recordId;
                }
            }
        }

        sort($sourceKeys);

        return $sourceKeys;
    }

    /**
     * @param  array<int, array{source_table: string, id?: int, source_record_id?: int}>  $sources
     * @return array<int, string>
     */
    private function productionSourceKeys(array $sources): array
    {
        $keys = array_map(
            static fn (array $source): string => (string) ($source['source_table'] ?? '').':'.(int) ($source['source_record_id'] ?? $source['id'] ?? 0),
            $sources,
        );
        sort($keys);

        return $keys;
    }

    /**
     * @param  array<int, array{source_table: string, id: int}>  $sources
     */
    private function lockProductionSourceRows(array $sources): void
    {
        usort($sources, static function (array $left, array $right): int {
            $tableOrder = strcmp((string) ($left['source_table'] ?? ''), (string) ($right['source_table'] ?? ''));

            return $tableOrder !== 0
                ? $tableOrder
                : ((int) ($left['id'] ?? 0) <=> (int) ($right['id'] ?? 0));
        });

        foreach ($sources as $source) {
            $table = (string) ($source['source_table'] ?? '');
            if (! in_array($table, ['production_records', 'production_box_records'], true) || ! Schema::hasTable($table)) {
                continue;
            }

            DB::table($table)
                ->where('id', (int) ($source['id'] ?? 0))
                ->lockForUpdate()
                ->first();
        }
    }

    private function productionQuantity(string $table, object $record, array $candidateColumns): int
    {
        foreach ($candidateColumns as $column) {
            if (Schema::hasColumn($table, $column)) {
                return max(0, (int) ($record->{$column} ?? 0));
            }
        }

        return 0;
    }

    /** @return array{start: string, end: string}|null */
    private function payrollPeriodDateRange(string $period): ?array
    {
        if (! preg_match('/^([A-Za-z]+)\s+(\d{1,2})-(\d{1,2}),\s*(\d{4})$/', trim($period), $matches)) {
            return null;
        }

        $month = date_parse("{$matches[1]} 1 {$matches[4]}");
        $year = (int) $matches[4];
        $startDay = (int) $matches[2];
        $endDay = (int) $matches[3];
        $monthNumber = (int) ($month['month'] ?? 0);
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

    /** @param array{start: string, end: string} $period */
    private function payrollProductionSourceQuery(string $table, int $beneficiaryId, array $period): ?Builder
    {
        if (! in_array($table, ['production_records', 'production_box_records'], true)
            || ! Schema::hasTable($table)
            || ! Schema::hasColumn($table, 'beneficiary_id')) {
            return null;
        }

        if ($table === 'production_box_records') {
            if (! Schema::hasColumn($table, 'production_date')) {
                return null;
            }

            $dateExpression = 'production_date';
            $harvestDateExpression = 'production_date';
            $packingDateExpression = 'production_date';
        } else {
            $hasHarvestDate = Schema::hasColumn($table, 'harvest_date');
            $hasPackingDate = Schema::hasColumn($table, 'packing_date');
            if (! $hasHarvestDate && ! $hasPackingDate) {
                return null;
            }

            $dateExpression = $hasHarvestDate && $hasPackingDate
                ? 'COALESCE(harvest_date, packing_date)'
                : ($hasHarvestDate ? 'harvest_date' : 'packing_date');
            $harvestDateExpression = $hasHarvestDate ? 'harvest_date' : 'null';
            $packingDateExpression = $hasPackingDate ? 'packing_date' : 'null';
        }

        $recordNumberExpression = Schema::hasColumn($table, 'record_no')
            ? 'record_no'
            : 'CAST(id AS TEXT)';
        $beneficiaryNameExpression = Schema::hasColumn($table, 'beneficiary_name')
            ? 'beneficiary_name'
            : 'null';

        $selects = [
            "'{$table}' as source_table",
            'id',
            "{$recordNumberExpression} as record_no",
            'beneficiary_id',
            "{$harvestDateExpression} as harvest_date",
            "{$packingDateExpression} as packing_date",
            "{$beneficiaryNameExpression} as beneficiary_name",
        ];

        foreach (self::PRODUCTION_CATEGORY_SOURCE_FIELDS as $category => $sourceColumns) {
            $selects[] = $this->payrollProductionSourceColumn($table, $sourceColumns)." as {$category}";
        }
        $selects[] = $this->payrollProductionSourceColumn($table, ['special_total', 'special_product']).' as special_total';

        return DB::table($table)
            ->selectRaw(implode(', ', $selects))
            ->where('beneficiary_id', $beneficiaryId)
            ->whereBetween(DB::raw($dateExpression), [$period['start'], $period['end']]);
    }

    /** @param array{start: string, end: string} $period */
    private function payrollAvailabilitySourceQuery(string $table, array $period): ?Builder
    {
        $dateExpression = $this->payrollProductionDateExpression($table);
        if ($dateExpression === null || ! Schema::hasColumn($table, 'beneficiary_id')) {
            return null;
        }

        $query = DB::table($table)
            ->select('beneficiary_id')
            ->selectRaw("COUNT(*) as available_record_count, MAX($dateExpression) as latest_production_date")
            ->whereNotNull('beneficiary_id')
            ->whereBetween(DB::raw($dateExpression), [$period['start'], $period['end']])
            ->whereNotExists(function (Builder $allocationQuery) use ($table): void {
                $allocationQuery
                    ->selectRaw('1')
                    ->from('payroll_slip_production_sources as allocations')
                    ->where('allocations.source_table', $table)
                    ->whereColumn('allocations.source_record_id', "{$table}.id");
            });
        $this->excludeLegacyPayrollProductionAllocations($query, $table, $table);

        return $query->groupBy('beneficiary_id');
    }

    private function excludeLegacyPayrollProductionAllocations(
        Builder $query,
        string $sourceAlias,
        ?string $fixedSourceTable = null,
        ?int $currentPayrollSlipId = null,
    ): Builder {
        if (! Schema::hasTable('payroll_slips')) {
            return $query;
        }

        $legacyAllocationColumns = [];
        foreach ([
            'production_records' => 'production_record_id',
            'production_box_records' => 'production_box_record_id',
        ] as $sourceTable => $column) {
            if (($fixedSourceTable === null || $fixedSourceTable === $sourceTable)
                && Schema::hasColumn('payroll_slips', $column)) {
                $legacyAllocationColumns[$sourceTable] = $column;
            }
        }

        if ($legacyAllocationColumns === []) {
            return $query;
        }

        return $query->whereNotExists(function (Builder $allocationQuery) use ($legacyAllocationColumns, $sourceAlias, $fixedSourceTable, $currentPayrollSlipId): void {
            $allocationQuery
                ->selectRaw('1')
                ->from('payroll_slips as legacy_allocations')
                ->when(
                    $currentPayrollSlipId !== null,
                    static fn (Builder $allocationQuery) => $allocationQuery->where('legacy_allocations.id', '<>', $currentPayrollSlipId),
                )
                ->where(function (Builder $sourceQuery) use ($legacyAllocationColumns, $sourceAlias, $fixedSourceTable): void {
                    foreach ($legacyAllocationColumns as $sourceTable => $column) {
                        $sourceQuery->orWhere(function (Builder $sourceMatch) use ($sourceTable, $column, $sourceAlias, $fixedSourceTable): void {
                            if ($fixedSourceTable === null) {
                                $sourceMatch->where("{$sourceAlias}.source_table", $sourceTable);
                            }

                            $sourceMatch->whereColumn("legacy_allocations.{$column}", "{$sourceAlias}.id");
                        });
                    }
                });
        });
    }

    /** @param array{start: string, end: string} $period
     * @return array<int, int>
     */
    private function ambiguousPayrollProductionBeneficiaryIds(array $period): array
    {
        $sourceDateQueries = [];
        foreach (['production_records', 'production_box_records'] as $table) {
            $dateExpression = $this->payrollProductionDateExpression($table);
            if ($dateExpression === null || ! Schema::hasColumn($table, 'beneficiary_id')) {
                continue;
            }

            $sourceDateQueries[] = DB::table($table)
                ->selectRaw("'{$table}' as source_table, beneficiary_id, {$dateExpression} as production_date")
                ->whereNotNull('beneficiary_id')
                ->whereBetween(DB::raw($dateExpression), [$period['start'], $period['end']])
                ->groupBy('beneficiary_id')
                ->groupBy(DB::raw($dateExpression));
        }

        if (count($sourceDateQueries) < 2) {
            return [];
        }

        $union = array_shift($sourceDateQueries);
        foreach ($sourceDateQueries as $sourceDateQuery) {
            $union->unionAll($sourceDateQuery);
        }

        return DB::query()
            ->fromSub($union, 'payroll_production_source_dates')
            ->select('beneficiary_id')
            ->groupBy('beneficiary_id', 'production_date')
            ->havingRaw('COUNT(DISTINCT source_table) > 1')
            ->pluck('beneficiary_id')
            ->map(static fn (mixed $beneficiaryId): int => (int) $beneficiaryId)
            ->unique()
            ->values()
            ->all();
    }

    private function payrollProductionDateExpression(string $table): ?string
    {
        if (! in_array($table, ['production_records', 'production_box_records'], true)
            || ! Schema::hasTable($table)) {
            return null;
        }

        if ($table === 'production_box_records') {
            return Schema::hasColumn($table, 'production_date') ? 'production_date' : null;
        }

        $hasHarvestDate = Schema::hasColumn($table, 'harvest_date');
        $hasPackingDate = Schema::hasColumn($table, 'packing_date');
        if (! $hasHarvestDate && ! $hasPackingDate) {
            return null;
        }

        return $hasHarvestDate && $hasPackingDate
            ? 'COALESCE(harvest_date, packing_date)'
            : ($hasHarvestDate ? 'harvest_date' : 'packing_date');
    }

    private function payrollProductionSourceColumn(string $table, array $candidates): string
    {
        foreach ($candidates as $column) {
            if (Schema::hasColumn($table, $column)) {
                return $column;
            }
        }

        return '0';
    }

    private function assertClientMoneyMatches(array $payload, string $field, string $expected): void
    {
        if (array_key_exists($field, $payload) && $payload[$field] !== null
            && $this->moneyToCents($payload[$field]) !== $this->moneyToCents($expected)) {
            $this->rejectPayrollMismatch($field, 'The submitted amount does not match the server-calculated payroll amount. Review the payroll breakdown and try again.');
        }
    }

    private function rejectPayrollMismatch(string $field, string $message): never
    {
        throw ValidationException::withMessages([$field => $message]);
    }

    private function isProductionSourceAllocationConflict(QueryException $exception): bool
    {
        $message = strtolower($exception->getMessage());

        return str_contains($message, 'payroll_source_allocation_unique')
            || (str_contains($message, 'payroll_slip_production_sources.source_table')
                && str_contains($message, 'payroll_slip_production_sources.source_record_id'));
    }

    private function syncProductionSources(int $payrollSlipId, array $sources): void
    {
        if (! Schema::hasTable('payroll_slip_production_sources')) {
            abort(503, 'Payroll production source tracking is unavailable. Apply the payroll production sources migration before preparing payroll.');
        }

        $currentAllocations = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlipId)
            ->lockForUpdate()
            ->get(['source_table', 'source_record_id'])
            ->map(static fn (object $allocation): array => [
                'source_table' => (string) $allocation->source_table,
                'source_record_id' => (int) $allocation->source_record_id,
            ])
            ->all();
        $requestedAllocations = array_map(static fn (array $source): array => [
            'source_table' => (string) $source['source_table'],
            'source_record_id' => (int) $source['source_record_id'],
        ], $sources);
        $sortAllocations = static function (array $allocations): array {
            usort(
                $allocations,
                static fn (array $left, array $right): int => [
                    $left['source_table'],
                    $left['source_record_id'],
                ] <=> [
                    $right['source_table'],
                    $right['source_record_id'],
                ],
            );

            return $allocations;
        };

        $sortedCurrentAllocations = $sortAllocations($currentAllocations);
        $sortedRequestedAllocations = $sortAllocations($requestedAllocations);
        if ($sortedCurrentAllocations === $sortedRequestedAllocations) {
            return;
        }

        $currentKeys = array_map(
            static fn (array $source): string => $source['source_table'].':'.$source['source_record_id'],
            $sortedCurrentAllocations,
        );
        $requestedKeys = array_map(
            static fn (array $source): string => $source['source_table'].':'.$source['source_record_id'],
            $sortedRequestedAllocations,
        );
        if (array_diff($currentKeys, $requestedKeys) !== []) {
            $this->rejectPayrollMismatch(
                'production_sources',
                'Existing payroll production sources cannot be removed or replaced during an edit.',
            );
        }

        $existingKeyLookup = array_fill_keys($currentKeys, true);
        $newAllocations = array_values(array_filter(
            $requestedAllocations,
            static fn (array $source): bool => ! isset($existingKeyLookup[$source['source_table'].':'.$source['source_record_id']]),
        ));
        if ($newAllocations === []) {
            return;
        }

        $timestamp = now();
        DB::table('payroll_slip_production_sources')->insert(array_map(
            static fn (array $source): array => [
                'payroll_slip_id' => $payrollSlipId,
                'source_table' => $source['source_table'],
                'source_record_id' => $source['source_record_id'],
                'created_at' => $timestamp,
                'updated_at' => $timestamp,
            ],
            $newAllocations,
        ));
    }

    private function markProductionSourcesSettled(object $payrollSlip, int $approverId, Carbon $settledAt): void
    {
        $sources = $this->storedProductionSources($payrollSlip);
        if ($sources === []) {
            $this->rejectPayrollMismatch('production_sources', 'This payroll slip has no production source allocations to settle.');
        }

        $allocationSources = array_map(static fn (array $source): array => [
            'source_table' => $source['source_table'],
            'source_record_id' => $source['id'],
        ], $sources);
        $this->syncProductionSources((int) $payrollSlip->id, $allocationSources);

        $allocations = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlip->id)
            ->orderBy('id')
            ->lockForUpdate()
            ->get(['id', 'settled_at', 'settled_by']);

        abort_if($allocations->isEmpty(), 422, 'This payroll slip has no production source allocations to settle.');
        abort_if(
            $allocations->contains(static fn (object $allocation): bool => $allocation->settled_at !== null || $allocation->settled_by !== null),
            409,
            'One or more production source allocations have already been settled.',
        );

        $updated = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlip->id)
            ->whereNull('settled_at')
            ->whereNull('settled_by')
            ->update([
                'settled_at' => $settledAt,
                'settled_by' => $approverId,
                'updated_at' => $settledAt,
            ]);

        abort_if(
            $updated !== $allocations->count(),
            409,
            'Production source settlement changed during approval. No payroll or credit changes were saved.',
        );
    }

    private function storedProductionSources(object $payrollSlip): array
    {
        if (Schema::hasTable('payroll_slip_production_sources')) {
            $sources = DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $payrollSlip->id)
                ->orderBy('source_table')
                ->orderBy('source_record_id')
                ->get(['source_table', 'source_record_id'])
                ->map(static fn (object $source): array => [
                    'source_table' => (string) $source->source_table,
                    'id' => (int) $source->source_record_id,
                ])
                ->all();
            if ($sources !== []) {
                return $sources;
            }
        }

        if (! empty($payrollSlip->production_record_id)) {
            return [['source_table' => 'production_records', 'id' => (int) $payrollSlip->production_record_id]];
        }
        if (! empty($payrollSlip->production_box_record_id)) {
            return [['source_table' => 'production_box_records', 'id' => (int) $payrollSlip->production_box_record_id]];
        }

        return [];
    }

    /**
     * @return array{
     *     payload: array<string, mixed>,
     *     overall_result: ?string,
     *     items: array<string, array{result: string, reason: ?string}>,
     *     return_category: ?string,
     *     return_reason: ?string
     * }
     */
    private function validatedFinanceAssessment(Request $request, bool $returning): array
    {
        $requestData = $request->all();
        $hasLegacyFormat = array_key_exists('manual_assessments', $requestData);
        $hasConsolidatedFormat = array_key_exists('overall_result', $requestData)
            || array_key_exists('discrepancies', $requestData);

        if ($hasLegacyFormat && $hasConsolidatedFormat) {
            throw ValidationException::withMessages([
                'manual_assessments' => ['Submit either the legacy assessments or the consolidated assessment, not both.'],
            ]);
        }

        if (! $hasConsolidatedFormat) {
            $rules = [
                'manual_assessments' => ['required', 'array', 'size:'.count(self::FINANCE_ASSESSMENT_KEYS)],
                'manual_assessments.*.key' => ['required', 'string', Rule::in(self::FINANCE_ASSESSMENT_KEYS)],
                'manual_assessments.*.result' => ['required', Rule::in(['Matched', 'Not Matched'])],
                'remarks' => ['nullable', 'string'],
            ];
            if ($returning) {
                $rules['category'] = ['required', 'string', 'max:255'];
                $rules['reason'] = ['required', 'string'];
            }

            $payload = $request->validate($rules);
            $normalized = $this->normalizeFinanceAssessments(
                $payload['manual_assessments'],
                requireMismatch: $returning,
            );
            $items = [];
            foreach ($normalized as $key => $result) {
                if ($returning && $result === 'Not Matched' && ! in_array($key, ['beneficiary', 'labor', 'other'], true)) {
                    throw ValidationException::withMessages([
                        'manual_assessments' => ['Use the targeted correction form for production records. Material credits and system-calculated amounts cannot be manually corrected in payroll.'],
                    ]);
                }
                $items[$key] = ['result' => $result, 'reason' => null];
            }

            return [
                'payload' => $payload,
                'overall_result' => null,
                'items' => $items,
                'return_category' => $returning ? $payload['category'] : null,
                'return_reason' => $returning ? $payload['reason'] : null,
            ];
        }

        $overallResult = $request->input('overall_result');
        $validatedDecision = validator(
            ['overall_result' => $overallResult],
            ['overall_result' => ['required', Rule::in(['Matched', 'Not Matched'])]],
        )->validate()['overall_result'];
        $discrepancyRules = $validatedDecision === 'Not Matched'
            ? ['required', 'array', 'min:1', 'max:'.count(self::FINANCE_DISCREPANCY_CATEGORIES)]
            : ['sometimes', 'array', 'size:0'];
        $payload = $request->validate([
            'overall_result' => ['required', Rule::in(['Matched', 'Not Matched'])],
            'discrepancies' => $discrepancyRules,
            'discrepancies.*.key' => ['required', 'string', Rule::in(array_keys(self::FINANCE_DISCREPANCY_CATEGORIES))],
            'discrepancies.*.reason' => ['required', 'string'],
            'discrepancies.*.source_records' => ['sometimes', 'array', 'max:200'],
            'discrepancies.*.source_records.*.source_table' => ['required_with:discrepancies.*.source_records', Rule::in(['production_records', 'production_box_records'])],
            'discrepancies.*.source_records.*.source_record_id' => ['required_with:discrepancies.*.source_records', 'integer', 'min:1'],
            'remarks' => ['nullable', 'string'],
        ]);

        if ($returning && $validatedDecision !== 'Not Matched') {
            throw ValidationException::withMessages([
                'overall_result' => ['Only a Not Matched assessment can be returned for correction.'],
            ]);
        }
        if (! $returning && $validatedDecision !== 'Matched') {
            throw ValidationException::withMessages([
                'overall_result' => ['A Not Matched assessment must be returned for correction.'],
            ]);
        }

        $items = [];
        foreach ($payload['discrepancies'] ?? [] as $index => $discrepancy) {
            $key = (string) $discrepancy['key'];
            $reason = trim((string) $discrepancy['reason']);
            if (isset($items[$key])) {
                throw ValidationException::withMessages([
                    "discrepancies.{$index}.key" => ['Each discrepancy area may be selected only once.'],
                ]);
            }
            if ($reason === '') {
                throw ValidationException::withMessages([
                    "discrepancies.{$index}.reason" => ['Enter a reason for each selected discrepancy area.'],
                ]);
            }

            $sourceRecords = $discrepancy['source_records'] ?? [];
            if ($key === 'production' && $sourceRecords === []) {
                throw ValidationException::withMessages([
                    "discrepancies.{$index}.source_records" => ['Select at least one production record to correct.'],
                ]);
            }
            if ($key !== 'production' && $sourceRecords !== []) {
                throw ValidationException::withMessages([
                    "discrepancies.{$index}.source_records" => ['Production records may only be included in a Production Record correction.'],
                ]);
            }

            $sourceIdentities = array_map(
                static fn (array $source): string => $source['source_table'].':'.$source['source_record_id'],
                $sourceRecords,
            );
            if (count(array_unique($sourceIdentities)) !== count($sourceIdentities)) {
                throw ValidationException::withMessages([
                    "discrepancies.{$index}.source_records" => ['Select each production record only once.'],
                ]);
            }

            $items[$key] = [
                'result' => 'Not Matched',
                'reason' => $reason,
                'source_records' => array_map(static fn (array $source): array => [
                    'source_table' => (string) $source['source_table'],
                    'source_record_id' => (int) $source['source_record_id'],
                ], $sourceRecords),
            ];
        }

        $returnCategory = null;
        $returnReason = null;
        if ($validatedDecision === 'Not Matched') {
            $returnCategory = 'Finance assessment discrepancies';
            $returnReason = $this->formatFinanceDiscrepancies($items);
        }

        return [
            'payload' => $payload,
            'overall_result' => $validatedDecision,
            'items' => $items,
            'return_category' => $returnCategory,
            'return_reason' => $returnReason,
        ];
    }

    /** @param array<string, array{result: string, reason: ?string}> $items */
    private function formatFinanceDiscrepancies(array $items): string
    {
        return implode("\n", array_map(
            static fn (string $key, array $item): string => "{$key}: {$item['reason']}",
            array_keys($items),
            array_values($items),
        ));
    }

    /**
     * @param  array<int, array{key: string, result: string}>  $submittedAssessments
     * @return array<string, string>
     */
    private function normalizeFinanceAssessments(array $submittedAssessments, bool $requireMismatch): array
    {
        $assessments = [];
        foreach ($submittedAssessments as $assessment) {
            $key = (string) ($assessment['key'] ?? '');
            if (isset($assessments[$key])) {
                throw ValidationException::withMessages([
                    'manual_assessments' => ['Each Finance assessment area must be submitted exactly once.'],
                ]);
            }

            $assessments[$key] = (string) ($assessment['result'] ?? '');
        }

        $submittedKeys = array_keys($assessments);
        $requiredKeys = self::FINANCE_ASSESSMENT_KEYS;
        sort($submittedKeys);
        sort($requiredKeys);
        if ($submittedKeys !== $requiredKeys) {
            throw ValidationException::withMessages([
                'manual_assessments' => ['Complete every required Finance assessment area before continuing.'],
            ]);
        }

        $hasMismatch = in_array('Not Matched', $assessments, true);
        if ($requireMismatch && ! $hasMismatch) {
            throw ValidationException::withMessages([
                'manual_assessments' => ['Mark at least one assessment area as Not Matched before returning the payroll.'],
            ]);
        }
        if (! $requireMismatch && $hasMismatch) {
            throw ValidationException::withMessages([
                'manual_assessments' => ['A mismatched payroll cannot be validated. Return it for correction instead.'],
            ]);
        }

        return $assessments;
    }

    /** @param array<string, array{result: string, reason: ?string}> $assessments */
    private function storeFinanceAssessment(
        int $payrollSlipId,
        array $assessments,
        int $financeOfficerId,
        string $decision,
        ?string $overallResult,
    ): void {
        if (! Schema::hasTable('payroll_finance_assessment_batches')
            || ! Schema::hasTable('payroll_finance_assessments')) {
            abort(503, 'Finance assessment tracking is unavailable. Apply the Finance assessment migration before validating payroll.');
        }

        $timestamp = now();
        $hasOverallResultColumn = Schema::hasColumn('payroll_finance_assessment_batches', 'overall_result');
        $hasReasonColumn = Schema::hasColumn('payroll_finance_assessments', 'reason');
        $hasDiscrepancyReasons = collect($assessments)->contains(static fn (array $assessment): bool => $assessment['reason'] !== null);

        if ($overallResult !== null && ! $hasOverallResultColumn) {
            abort(503, 'Consolidated Finance assessments are unavailable. Apply the consolidated assessment migration before continuing.');
        }
        if ($hasDiscrepancyReasons && ! $hasReasonColumn) {
            abort(503, 'Finance discrepancy reasons are unavailable. Apply the consolidated assessment migration before continuing.');
        }

        $batchValues = [
            'payroll_slip_id' => $payrollSlipId,
            'assessed_by' => $financeOfficerId,
            'decision' => $decision,
            'created_at' => $timestamp,
            'updated_at' => $timestamp,
        ];
        if ($hasOverallResultColumn) {
            $batchValues['overall_result'] = $overallResult;
        }
        $batchId = DB::table('payroll_finance_assessment_batches')->insertGetId($batchValues);

        if ($assessments === []) {
            return;
        }

        $assessmentRows = array_map(
            static fn (string $key, array $assessment): array => [
                'assessment_batch_id' => $batchId,
                'assessment_key' => $key,
                'result' => $assessment['result'],
                'reason' => $assessment['reason'],
                'created_at' => $timestamp,
                'updated_at' => $timestamp,
            ],
            array_keys($assessments),
            array_values($assessments),
        );
        foreach ($assessmentRows as &$assessmentRow) {
            if (! $hasReasonColumn) {
                unset($assessmentRow['reason']);
            }
        }
        unset($assessmentRow);

        DB::table('payroll_finance_assessments')->insert($assessmentRows);
    }

    private function assertLatestFinanceAssessmentMatched(int $payrollSlipId): void
    {
        if (! Schema::hasTable('payroll_finance_assessment_batches')
            || ! Schema::hasTable('payroll_finance_assessments')) {
            abort(503, 'Finance assessment tracking is unavailable. Apply the Finance assessment migration before approving payroll.');
        }

        $batch = DB::table('payroll_finance_assessment_batches')
            ->where('payroll_slip_id', $payrollSlipId)
            ->orderByDesc('id')
            ->first();
        if (! $batch || $batch->decision !== 'validated') {
            $this->rejectPayrollMismatch('manual_assessments', 'Manager approval requires a complete matched Finance assessment for this payroll slip.');
        }

        $assessments = DB::table('payroll_finance_assessments')
            ->where('assessment_batch_id', $batch->id)
            ->get(['assessment_key', 'result']);
        if (isset($batch->overall_result)) {
            if ($batch->overall_result !== 'Matched' || $assessments->isNotEmpty()) {
                $this->rejectPayrollMismatch('manual_assessments', 'The Finance assessment is incomplete or contains a mismatch; payroll cannot be approved.');
            }

            return;
        }

        $keys = $assessments->pluck('assessment_key')->all();
        sort($keys);
        $requiredKeys = self::FINANCE_ASSESSMENT_KEYS;
        sort($requiredKeys);
        if ($keys !== $requiredKeys || $assessments->contains(fn (object $assessment): bool => $assessment->result !== 'Matched')) {
            $this->rejectPayrollMismatch('manual_assessments', 'The Finance assessment is incomplete or contains a mismatch; payroll cannot be approved.');
        }
    }

    private function assertPayrollProductionAndFinancialsMatch(
        object $payrollSlip,
        Collection $credits,
        PayrollSourcePricingService $sourcePricingService,
        PerHarvestPricingCalculator $pricingCalculator,
        PayrollSettlementService $settlementService,
    ): void {
        if (! empty($payrollSlip->pricing_calculation_rule_id)) {
            $this->assertStoredManagerPricedPayrollMatches($payrollSlip, $credits, $sourcePricingService, $pricingCalculator, $settlementService);

            return;
        }

        $this->assertCreditDeductionMatches($payrollSlip, $credits);
        $this->assertStoredProductionAndFinancialsMatch($payrollSlip, $credits);
    }

    private function assertStoredManagerPricedPayrollMatches(
        object $payrollSlip,
        Collection $credits,
        PayrollSourcePricingService $sourcePricingService,
        PerHarvestPricingCalculator $pricingCalculator,
        PayrollSettlementService $settlementService,
    ): void {
        abort_unless(
            Schema::hasTable('payroll_source_pricing_snapshots')
                && Schema::hasTable('payroll_box_rate_versions')
                && Schema::hasColumn('payroll_slips', 'pricing_calculation_rule_id')
                && Schema::hasColumn('payroll_slips', 'exact_gross_php')
                && Schema::hasColumn('payroll_slips', 'gross_rounding_adjustment_php'),
            503,
            'Saved per-harvest pricing snapshots are unavailable for payroll reconciliation.',
        );

        $sources = $this->storedProductionSources($payrollSlip);
        if ($sources === []) {
            $this->rejectPayrollMismatch('production_sources', 'This payroll slip has no traceable production source records and cannot proceed.');
        }

        $production = $this->productionSourceSummary(
            (int) $payrollSlip->beneficiary_id,
            (string) $payrollSlip->payroll_period,
            $sources,
            lockForUpdate: true,
            currentPayrollSlipId: (int) $payrollSlip->id,
            requiredProductionSources: $sources,
        );
        $liveSources = collect($production['source_details'])->keyBy(
            static fn (array $source): string => $source['source_table'].':'.$source['source_record_id'],
        );
        $pricedSources = $sourcePricingService->priceSources($production['source_details'], (int) $payrollSlip->id, requireSavedSnapshots: true);
        $exactSourceGrossAmounts = [];

        foreach ($pricedSources as $source) {
            $sourceKey = $source['source_table'].':'.$source['source_record_id'];
            $liveSource = $liveSources->get($sourceKey);
            if (! $liveSource
                || $source['production_date'] !== $liveSource['production_date']
                || $source['calculation_rule_id'] !== $payrollSlip->pricing_calculation_rule_id) {
                $this->rejectPayrollMismatch('pricing_snapshots', 'A saved pricing snapshot does not match its payroll source or calculation rule.');
            }

            $usdPrices = [];
            $quantities = [];
            foreach ($source['categories'] as $category => $calculation) {
                if ((int) $calculation['quantity'] !== (int) $liveSource['quantities'][$category]) {
                    $this->rejectPayrollMismatch('pricing_snapshots', 'A saved pricing quantity does not match its locked production source.');
                }
                $usdPrices[$category] = (string) $calculation['usd_price'];
                $quantities[$category] = (int) $calculation['quantity'];
            }

            $rateVersion = DB::table('payroll_box_rate_versions')
                ->where('id', $source['rate_version_record_id'])
                ->first();
            if (! $rateVersion
                || (string) $rateVersion->version_id !== $source['applied_rate_version_id']
                || (string) $rateVersion->effective_date !== $source['rate_effective_date']) {
                $this->rejectPayrollMismatch('pricing_snapshots', 'A saved pricing snapshot references a missing or changed Box Rate Version.');
            }

            $rateFieldMap = [
                'class_a_big_hands' => 'class_a_big_hands_usd_price',
                'class_a_small_hands' => 'class_a_small_hands_usd_price',
                'class_a_cps' => 'class_a_cps_usd_price',
                'class_b_big_hands' => 'class_b_big_hands_usd_price',
                'class_b_small_hands' => 'class_b_small_hands_usd_price',
                'class_b_cps' => 'class_b_cps_usd_price',
                'special_product' => 'special_usd_price',
            ];
            foreach ($rateFieldMap as $category => $rateField) {
                if (! $this->decimalValuesMatch($rateVersion->{$rateField}, $usdPrices[$category])) {
                    $this->rejectPayrollMismatch('pricing_snapshots', 'A saved USD price does not match its referenced Box Rate Version.');
                }
            }
            if (! $this->decimalValuesMatch($rateVersion->usd_to_php_rate, $source['usd_to_php_rate'])) {
                $this->rejectPayrollMismatch('pricing_snapshots', 'A saved exchange-rate snapshot does not match its referenced Box Rate Version.');
            }

            $recalculated = $pricingCalculator->calculate($source['usd_to_php_rate'], $usdPrices, $quantities);
            foreach ($recalculated['categories'] as $category => $calculation) {
                if (! $this->decimalValuesMatch($calculation['php_unit_rate_exact'], $source['categories'][$category]['php_unit_rate_exact'])
                    || ! $this->decimalValuesMatch($calculation['php_earnings_exact'], $source['categories'][$category]['php_earnings_exact'])) {
                    $this->rejectPayrollMismatch('pricing_snapshots', 'A saved per-harvest unit rate or earnings value does not reconcile to its exact source inputs.');
                }
            }
            if (! $this->decimalValuesMatch($recalculated['source_gross_php_exact'], $source['source_gross_php_exact'])) {
                $this->rejectPayrollMismatch('pricing_snapshots', 'A saved per-harvest gross amount does not reconcile to its exact category earnings.');
            }

            $exactSourceGrossAmounts[] = $recalculated['source_gross_php_exact'];
        }

        $creditAmount = $settlementService->sumMoneyAmounts($credits->pluck('remaining_balance')->all(), 'Material credit deduction');
        $deductionItems = Schema::hasTable('payroll_deductions')
            ? DB::table('payroll_deductions')->where('payroll_slip_id', $payrollSlip->id)->pluck('amount')->all()
            : [];
        $otherDeductions = $deductionItems !== []
            ? $settlementService->sumMoneyAmounts($deductionItems, 'Other deductions')
            : (string) ($payrollSlip->other_deductions ?? '0.00');
        $settlement = $settlementService->settle(
            $exactSourceGrossAmounts,
            $creditAmount,
            $payrollSlip->previous_balance ?? '0.00',
            $payrollSlip->labor_cost ?? '0.00',
            $otherDeductions,
        );

        foreach ([
            'pricing_calculation_rule_id' => $settlement['calculation_rule_id'],
            'exact_gross_php' => $settlement['exact_gross_php'],
            'gross_rounding_adjustment_php' => $settlement['gross_rounding_adjustment_php'],
            'gross_amount' => $settlement['gross_php'],
            'gross_income' => $settlement['gross_php'],
            'credit_deduction' => $settlement['credit_deduction_php'],
            'material_deduction' => $settlement['credit_deduction_php'],
            'previous_balance' => $settlement['previous_balance_php'],
            'labor_cost' => $settlement['labor_cost_php'],
            'other_deductions' => $settlement['other_deductions_php'],
            'total_deductions' => $settlement['total_deductions_php'],
            'net_amount' => $settlement['net_php'],
            'net_income' => $settlement['net_php'],
        ] as $field => $expected) {
            $isRuleIdentifier = $field === 'pricing_calculation_rule_id';
            $matches = $isRuleIdentifier
                ? (string) ($payrollSlip->{$field} ?? '') === (string) $expected
                : $this->decimalValuesMatch($payrollSlip->{$field} ?? null, $expected);
            if (Schema::hasColumn('payroll_slips', $field) && ! $matches) {
                $this->rejectPayrollMismatch($field, 'Saved payroll totals do not reconcile to the immutable per-harvest pricing snapshots and deductions.');
            }
        }
    }

    private function decimalValuesMatch(mixed $left, mixed $right): bool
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

    private function assertStoredProductionAndFinancialsMatch(object $payrollSlip, Collection $credits): void
    {
        foreach (array_keys(self::PRODUCTION_CATEGORY_SOURCE_FIELDS) as $category) {
            if (! Schema::hasColumn('payroll_slips', "{$category}_price")) {
                abort(503, 'Seven-rate payroll pricing is unavailable. Apply the payroll category-rate migration before continuing.');
            }

            if ($payrollSlip->{"{$category}_price"} === null) {
                $this->rejectPayrollMismatch('category_rates', 'This legacy payroll uses the prior three-rate structure. Enter all six category rates and resubmit it for reconciliation before it can proceed.');
            }
        }

        $sources = $this->storedProductionSources($payrollSlip);
        if ($sources === []) {
            $this->rejectPayrollMismatch('production_sources', 'This payroll slip has no traceable production source records and cannot proceed.');
        }

        $production = $this->productionSourceSummary(
            (int) $payrollSlip->beneficiary_id,
            (string) $payrollSlip->payroll_period,
            $sources,
            lockForUpdate: true,
            currentPayrollSlipId: (int) $payrollSlip->id,
            requiredProductionSources: $sources,
        );
        foreach ([
            'class_a_boxes' => $production['class_a_boxes'],
            'class_b_boxes' => $production['class_b_boxes'],
            'special_boxes' => $production['special_boxes'],
        ] as $field => $expected) {
            $stored = $field === 'special_boxes'
                ? ($payrollSlip->special_boxes ?? $payrollSlip->special_product_boxes ?? 0)
                : ($payrollSlip->{$field} ?? 0);
            if ((int) $stored !== $expected) {
                $this->rejectPayrollMismatch($field, 'Saved production quantities no longer match the referenced production records. Correct the payroll before proceeding.');
            }
        }

        $grossCents = 0;
        foreach (self::PRODUCTION_CATEGORY_SOURCE_FIELDS as $category => $_sourceFields) {
            $grossCents += $production[$category] * $this->moneyToCents($payrollSlip->{"{$category}_price"});
        }
        $grossCents += $production['special_boxes'] * $this->moneyToCents($payrollSlip->special_price ?? 0);
        $storedGross = $payrollSlip->gross_amount ?? $payrollSlip->gross_income ?? 0;
        if ($this->moneyToCents($storedGross) !== $grossCents) {
            $this->rejectPayrollMismatch('gross_amount', 'Saved gross income does not match the referenced quantities and payroll rates.');
        }

        $otherDeductionsCents = $this->moneyToCents($payrollSlip->other_deductions ?? 0);
        if (Schema::hasTable('payroll_deductions')) {
            $deductionItems = DB::table('payroll_deductions')
                ->where('payroll_slip_id', $payrollSlip->id)
                ->get(['amount']);
            $deductionItemsCents = $deductionItems
                ->sum(fn (object $item): int => $this->moneyToCents($item->amount));
            if ($deductionItems->isNotEmpty()) {
                if ($deductionItemsCents !== $otherDeductionsCents) {
                    $this->rejectPayrollMismatch('other_deductions', 'Saved other deductions do not match the itemized deduction records.');
                }
                $otherDeductionsCents = $deductionItemsCents;
            }
        }

        $creditCents = $this->totalOutstandingCents($credits);
        $savedCreditCents = $this->moneyToCents($payrollSlip->credit_deduction ?? $payrollSlip->material_deduction ?? 0);
        if ($savedCreditCents !== $creditCents) {
            $this->rejectPayrollMismatch('credit_deduction', 'Saved material credit deduction no longer matches the beneficiary credit ledger.');
        }
        if (Schema::hasColumn('payroll_slips', 'material_deduction')
            && $this->moneyToCents($payrollSlip->material_deduction ?? 0) !== $creditCents) {
            $this->rejectPayrollMismatch('material_deduction', 'Saved material deduction does not match the beneficiary credit ledger.');
        }

        $totalDeductionsCents = $creditCents
            + $this->moneyToCents($payrollSlip->previous_balance ?? 0)
            + $this->moneyToCents($payrollSlip->labor_cost ?? 0)
            + $otherDeductionsCents;
        if ($this->moneyToCents($payrollSlip->total_deductions ?? 0) !== $totalDeductionsCents) {
            $this->rejectPayrollMismatch('total_deductions', 'Saved deductions do not match the payroll deduction breakdown.');
        }
        if ($this->moneyToCents($payrollSlip->net_amount ?? $payrollSlip->net_income ?? 0) !== $grossCents - $totalDeductionsCents) {
            $this->rejectPayrollMismatch('net_amount', 'Saved net income does not equal gross income minus total deductions.');
        }
    }

    private function outstandingCreditTransactions(int $beneficiaryId, bool $lockForUpdate = false): Collection
    {
        $beneficiaryCodeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $beneficiaryQuery = DB::table('beneficiaries')
            ->select('id', $beneficiaryCodeColumn.' as beneficiary_code')
            ->where('id', $beneficiaryId);

        if ($lockForUpdate) {
            $beneficiaryQuery->lockForUpdate();
        }

        $beneficiary = $beneficiaryQuery->first();
        abort_if(! $beneficiary || ! is_string($beneficiary->beneficiary_code) || trim($beneficiary->beneficiary_code) === '', 422, 'The payroll beneficiary has no registered beneficiary code for credit reconciliation.');

        $query = DB::table('credit_transactions')
            ->where('beneficiary_account_id', trim($beneficiary->beneficiary_code))
            ->where('remaining_balance', '>', 0)
            ->orderBy('id');

        if ($lockForUpdate) {
            $query->lockForUpdate();
        }

        return $query->get();
    }

    /**
     * @param  array<int, array<string, mixed>>  $sourceDetails
     */
    private function payrollEligibilityFingerprint(
        int $beneficiaryId,
        string $payrollPeriod,
        array $sourceDetails,
        Collection $credits,
    ): string {
        $sources = collect($sourceDetails)
            ->map(static function (array $source): array {
                $quantities = $source['quantities'];
                ksort($quantities);

                return [
                    'source_table' => (string) $source['source_table'],
                    'source_record_id' => (int) $source['source_record_id'],
                    'source_reference' => (string) $source['source_reference'],
                    'production_date' => (string) $source['production_date'],
                    'quantities' => $quantities,
                ];
            })
            ->sortBy(static fn (array $source): string => $source['source_table'].':'.str_pad((string) $source['source_record_id'], 20, '0', STR_PAD_LEFT))
            ->values()
            ->all();
        $creditRows = $credits
            ->map(static fn (object $credit): array => [
                'id' => (int) $credit->id,
                'credit_no' => (string) ($credit->credit_no ?? ''),
                'credit_date' => (string) ($credit->credit_date ?? ''),
                'beneficiary_account_id' => (string) ($credit->beneficiary_account_id ?? ''),
                'beneficiary_name' => (string) ($credit->beneficiary_name ?? ''),
                'material_name' => (string) ($credit->material_name ?? ''),
                'quantity' => (string) ($credit->quantity ?? ''),
                'unit' => (string) ($credit->unit ?? ''),
                'unit_cost' => (string) ($credit->unit_cost ?? ''),
                'amount' => (string) ($credit->amount ?? ''),
                'remaining_balance' => (string) ($credit->remaining_balance ?? ''),
                'status' => (string) ($credit->status ?? ''),
                'receipt_no' => (string) ($credit->receipt_no ?? ''),
                'updated_at' => (string) ($credit->updated_at ?? ''),
            ])
            ->sortBy('id')
            ->values()
            ->all();
        $snapshot = json_encode([
            'beneficiary_id' => $beneficiaryId,
            'payroll_period' => $payrollPeriod,
            'production_sources' => $sources,
            'credit_transactions' => $creditRows,
        ], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);

        return hash_hmac('sha256', $snapshot, (string) config('app.key'));
    }

    /**
     * @param  array<int, array<string, mixed>>  $sourceDetails
     */
    private function assertEligibilityFingerprintMatches(
        string $expectedFingerprint,
        int $beneficiaryId,
        string $payrollPeriod,
        array $sourceDetails,
        Collection $credits,
    ): void {
        $actualFingerprint = $this->payrollEligibilityFingerprint(
            $beneficiaryId,
            $payrollPeriod,
            $sourceDetails,
            $credits,
        );

        abort_unless(
            hash_equals($actualFingerprint, $expectedFingerprint),
            409,
            'Production or material credit information changed after the preview. Refresh and review the updated payroll before saving or submitting.',
        );
    }

    private function creditTransactionsForPreview(Collection $credits): array
    {
        return $credits->map(static fn (object $credit): array => [
            'id' => (int) $credit->id,
            'credit_no' => (string) ($credit->credit_no ?? $credit->id),
            'credit_date' => $credit->credit_date,
            'beneficiary_name' => (string) ($credit->beneficiary_name ?? ''),
            'beneficiary_account_id' => (string) ($credit->beneficiary_account_id ?? ''),
            'material_name' => (string) ($credit->material_name ?? 'Material credit'),
            'quantity' => (string) ($credit->quantity ?? '0'),
            'unit' => (string) ($credit->unit ?? ''),
            'unit_cost' => (string) ($credit->unit_cost ?? '0'),
            'amount' => (string) ($credit->amount ?? '0'),
            'remaining_balance' => (string) ($credit->remaining_balance ?? '0'),
            'status' => (string) ($credit->status ?? 'Pending'),
            'receipt_no' => (string) ($credit->receipt_no ?? ''),
        ])->all();
    }

    private function assertCreditDeductionMatches(object $payrollSlip, Collection $credits): void
    {
        $actualCents = $this->totalOutstandingCents($credits);
        $savedCents = $this->moneyToCents($payrollSlip->credit_deduction ?? $payrollSlip->material_deduction ?? 0);

        abort_if(
            $savedCents !== $actualCents,
            422,
            'The beneficiary credit balance changed after payroll preparation. Refresh or update the payroll so its full outstanding credit deduction matches the ledger before continuing.',
        );
    }

    private function totalOutstandingCents(Collection $credits): int
    {
        return $credits->sum(fn (object $credit): int => $this->moneyToCents($credit->remaining_balance));
    }

    private function moneyToCents(mixed $amount): int
    {
        $formatted = number_format((float) ($amount ?? 0), 2, '.', '');
        $negative = str_starts_with($formatted, '-');
        $absolute = ltrim($formatted, '-');
        [$whole, $fraction] = array_pad(explode('.', $absolute, 2), 2, '00');
        $cents = ((int) $whole * 100) + (int) substr(str_pad($fraction, 2, '0'), 0, 2);

        return $negative ? -$cents : $cents;
    }

    private function centsToMoney(int $cents): string
    {
        $negative = $cents < 0;
        $absolute = abs($cents);

        return ($negative ? '-' : '').intdiv($absolute, 100).'.'.str_pad((string) ($absolute % 100), 2, '0', STR_PAD_LEFT);
    }

    private function validatedPayload(Request $request): array
    {
        $usesManagerRates = $request->input('pricing_mode') === 'manager_usd';

        return $request->validate([
            'pricing_mode' => ['nullable', Rule::in(['manager_usd'])],
            'slip_no' => ['nullable', 'string', 'max:255'],
            'beneficiary_id' => ['required', 'integer', Rule::exists('beneficiaries', 'id')],
            'beneficiary_name' => ['nullable', 'string', 'max:255'],
            'beneficiary_code' => ['nullable', 'string', 'max:255'],
            'beneficiary_contact_number' => ['nullable', 'string', 'max:255'],
            'beneficiary_address' => ['nullable', 'string'],
            'production_record_id' => ['nullable', 'integer'],
            'production_sources' => ['required', 'array', 'min:1'],
            'production_sources.*.source_table' => ['required', Rule::in(['production_records', 'production_box_records'])],
            'production_sources.*.id' => ['required', 'integer', 'min:1'],
            'source_eligibility_fingerprint' => $usesManagerRates
                ? ['required', 'string', 'regex:/^[a-f0-9]{64}$/i']
                : ['prohibited'],
            'payroll_period' => ['required', 'string', 'max:255'],
            'harvest_date' => ['nullable', 'date'],
            'class_a_boxes' => ['nullable', 'integer', 'min:0'],
            'class_b_boxes' => ['nullable', 'integer', 'min:0'],
            'special_boxes' => ['nullable', 'integer', 'min:0'],
            'class_a_big_hands' => ['nullable', 'integer', 'min:0'],
            'class_a_small_hands' => ['nullable', 'integer', 'min:0'],
            'class_a_cps' => ['nullable', 'integer', 'min:0'],
            'class_b_big_hands' => ['nullable', 'integer', 'min:0'],
            'class_b_small_hands' => ['nullable', 'integer', 'min:0'],
            'class_b_cps' => ['nullable', 'integer', 'min:0'],
            'class_a_price' => $usesManagerRates ? ['prohibited'] : ['nullable', 'numeric', 'min:0'],
            'class_b_price' => $usesManagerRates ? ['prohibited'] : ['nullable', 'numeric', 'min:0'],
            'class_a_big_hands_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'class_a_small_hands_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'class_a_cps_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'class_b_big_hands_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'class_b_small_hands_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'class_b_cps_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'special_price' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'material_deduction' => $usesManagerRates ? ['prohibited'] : ['nullable', 'numeric', 'min:0'],
            'previous_balance' => ['nullable', 'numeric', 'min:0', 'decimal:0,2'],
            'labor_cost' => $usesManagerRates ? ['nullable', 'numeric', 'min:0', 'decimal:0,2'] : ['nullable', 'numeric', 'min:0'],
            'other_deductions' => $usesManagerRates ? ['prohibited'] : ['nullable', 'numeric', 'min:0'],
            'other_deduction_items' => ['nullable', 'array'],
            'other_deduction_items.*.type' => ['required_with:other_deduction_items', 'string', 'max:255'],
            'other_deduction_items.*.amount' => $usesManagerRates
                ? ['required_with:other_deduction_items', 'numeric', 'min:'.self::MIN_AUTHORIZED_DEDUCTION_AMOUNT, 'decimal:0,2']
                : ['required_with:other_deduction_items', 'numeric', 'min:'.self::MIN_AUTHORIZED_DEDUCTION_AMOUNT],
            'gross_amount' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric'],
            'credit_deduction' => $usesManagerRates ? ['prohibited'] : ['nullable', 'numeric', 'min:0'],
            'total_deductions' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric', 'min:0'],
            'net_amount' => $usesManagerRates ? ['prohibited'] : ['required', 'numeric'],
            'validation_status' => ['required', Rule::in(['Draft', 'Submitted for Validation'])],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);
    }

    private function values(array $payload, ?string $slipNo, ?object $current = null): array
    {
        $validationStatus = $payload['validation_status'];
        $userId = $this->resolveUserId($payload['user_id'] ?? null, $payload['user_name'] ?? null);
        $usesManagerRates = ! empty($payload['pricing_calculation_rule_id']);

        $values = [
            'slip_no' => $slipNo,
            'beneficiary_id' => $payload['beneficiary_id'],
            'payroll_period' => $payload['payroll_period'],
            'harvest_date' => $payload['harvest_date'] ?? null,
            'class_a_boxes' => $payload['class_a_boxes'] ?? 0,
            'class_b_boxes' => $payload['class_b_boxes'] ?? 0,
            'special_boxes' => $payload['special_boxes'] ?? 0,
            'class_a_price' => $current?->class_a_price ?? 0,
            'class_b_price' => $current?->class_b_price ?? 0,
            'class_a_big_hands_price' => $usesManagerRates ? null : $payload['class_a_big_hands_price'],
            'class_a_small_hands_price' => $usesManagerRates ? null : $payload['class_a_small_hands_price'],
            'class_a_cps_price' => $usesManagerRates ? null : $payload['class_a_cps_price'],
            'class_b_big_hands_price' => $usesManagerRates ? null : $payload['class_b_big_hands_price'],
            'class_b_small_hands_price' => $usesManagerRates ? null : $payload['class_b_small_hands_price'],
            'class_b_cps_price' => $usesManagerRates ? null : $payload['class_b_cps_price'],
            'special_price' => $usesManagerRates ? 0 : ($payload['special_price'] ?? 0),
            'material_deduction' => $payload['material_deduction'] ?? 0,
            'previous_balance' => $payload['previous_balance'] ?? 0,
            'labor_cost' => $payload['labor_cost'] ?? 0,
            'other_deductions' => $payload['other_deductions'] ?? 0,
            'gross_amount' => $payload['gross_amount'],
            'credit_deduction' => $payload['credit_deduction'] ?? 0,
            'total_deductions' => $payload['total_deductions'],
            'net_amount' => $payload['net_amount'],
            'validation_status' => $validationStatus,
            'approval_status' => 'Pending Approval',
            'prepared_by' => $current?->prepared_by ?? $userId,
        ];

        if ($usesManagerRates) {
            $values['pricing_calculation_rule_id'] = $payload['pricing_calculation_rule_id'];
            $values['exact_gross_php'] = $payload['exact_gross_php'];
            $values['gross_rounding_adjustment_php'] = $payload['gross_rounding_adjustment_php'];
        }

        if (Schema::hasTable('payroll_batches') && Schema::hasColumn('payroll_slips', 'batch_id')) {
            $values['batch_id'] = $current?->batch_id ?? $this->batchId($payload['payroll_period'], $userId);
        }

        $beneficiarySnapshot = $this->beneficiarySnapshot($payload);
        foreach ($beneficiarySnapshot as $column => $value) {
            if (Schema::hasColumn('payroll_slips', $column)) {
                $values[$column] = $value;
            }
        }

        $singleSource = count($payload['production_sources'] ?? []) === 1
            ? $payload['production_sources'][0]
            : null;
        if (Schema::hasColumn('payroll_slips', 'production_record_id')) {
            $values['production_record_id'] = ($singleSource['source_table'] ?? null) === 'production_records'
                ? $singleSource['source_record_id']
                : null;
        }
        if (Schema::hasColumn('payroll_slips', 'production_box_record_id')) {
            $values['production_box_record_id'] = ($singleSource['source_table'] ?? null) === 'production_box_records'
                ? $singleSource['source_record_id']
                : null;
        }

        foreach ([
            'special_boxes' => 'special_product_boxes',
            'gross_amount' => 'gross_income',
            'net_amount' => 'net_income',
        ] as $currentColumn => $legacyColumn) {
            if ($usesManagerRates
                && Schema::hasColumn('payroll_slips', $currentColumn)
                && Schema::hasColumn('payroll_slips', $legacyColumn)) {
                $values[$legacyColumn] = $values[$currentColumn];
            } elseif (! Schema::hasColumn('payroll_slips', $currentColumn) && Schema::hasColumn('payroll_slips', $legacyColumn)) {
                $values[$legacyColumn] = $values[$currentColumn];
            }
        }

        if ($validationStatus === 'Submitted for Validation') {
            $isResubmission = ($current?->validation_status ?? '') === 'Returned for Correction';
            $values['submitted_at'] = now();
            $this->putIfColumn($values, 'validated_by', null);
            $this->putIfColumn($values, 'validated_at', null);
            $this->putIfColumn($values, 'approved_by', null);
            $this->putIfColumn($values, 'approved_at', null);
            if ($isResubmission) {
                $this->putIfColumn($values, 'resubmitted_at', now());
                $this->putIfColumn($values, 'resubmission_count', (int) ($current?->resubmission_count ?? 0) + 1);
            }
        }

        $timestamp = now();
        if ($current === null) {
            $this->putIfColumn($values, 'created_at', $timestamp);
        }
        $this->putIfColumn($values, 'updated_at', $timestamp);

        $availableColumns = array_fill_keys(Schema::getColumnListing('payroll_slips'), true);

        return array_intersect_key($values, $availableColumns);
    }

    private function putIfColumn(array &$values, string $column, mixed $value): void
    {
        if (Schema::hasColumn('payroll_slips', $column)) {
            $values[$column] = $value;
        }
    }

    private function batchId(string $period, ?int $userId): int
    {
        $batchNo = 'PB-'.preg_replace('/[^0-9A-Za-z]+/', '-', trim($period));
        $existing = DB::table('payroll_batches')->where('batch_no', $batchNo)->value('id');
        if ($existing) {
            return (int) $existing;
        }

        [$start, $end] = $this->periodDates($period);

        return DB::table('payroll_batches')->insertGetId([
            'batch_no' => $batchNo,
            'period_start' => $start,
            'period_end' => $end,
            'status' => 'Draft',
            'prepared_by' => $userId ?? DB::table('users')->value('id'),
            'total_amount' => 0,
        ]);
    }

    private function periodDates(string $period): array
    {
        if (preg_match('/([A-Za-z]+)\s+(\d{1,2})-(\d{1,2}),\s*(\d{4})/', $period, $matches)) {
            $start = date('Y-m-d', strtotime("{$matches[1]} {$matches[2]}, {$matches[4]}"));
            $end = date('Y-m-d', strtotime("{$matches[1]} {$matches[3]}, {$matches[4]}"));

            return [$start, $end];
        }

        $today = now()->toDateString();

        return [$today, $today];
    }

    private function nextSlipNo(): string
    {
        return 'BP-'.now()->format('YmdHis');
    }

    private function findSlip(int $id): object
    {
        $joinedBeneficiaryName = Schema::hasColumn('beneficiaries', 'full_name') ? 'beneficiaries.full_name' : 'beneficiaries.name';
        $beneficiaryName = Schema::hasColumn('payroll_slips', 'beneficiary_name')
            ? "COALESCE(NULLIF(payroll_slips.beneficiary_name, ''), $joinedBeneficiaryName)"
            : $joinedBeneficiaryName;
        $userNameColumn = Schema::hasColumn('users', 'full_name') ? 'full_name' : 'name';
        $preparedName = "prepared_user.$userNameColumn";
        $validatedName = "validated_user.$userNameColumn";
        $approvedName = "approved_user.$userNameColumn";
        $query = DB::table('payroll_slips')
            ->leftJoin('beneficiaries', 'beneficiaries.id', '=', 'payroll_slips.beneficiary_id')
            ->leftJoin('users as prepared_user', 'prepared_user.id', '=', 'payroll_slips.prepared_by')
            ->leftJoin('users as validated_user', 'validated_user.id', '=', 'payroll_slips.validated_by')
            ->leftJoin('users as approved_user', 'approved_user.id', '=', 'payroll_slips.approved_by');

        $returnedName = 'null';
        if (Schema::hasColumn('payroll_slips', 'returned_by')) {
            $query->leftJoin('users as returned_user', 'returned_user.id', '=', 'payroll_slips.returned_by');
            $returnedName = "returned_user.$userNameColumn";
        }

        $slip = $query
            ->selectRaw("payroll_slips.*, $beneficiaryName as beneficiary_name, $preparedName as prepared_by_name, $validatedName as validated_by_name, $approvedName as approved_by_name, $returnedName as returned_by_name")
            ->where('payroll_slips.id', $id)
            ->first();

        if ($slip && Schema::hasTable('payroll_deductions')) {
            $slip->deductions = DB::table('payroll_deductions')
                ->where('payroll_slip_id', $id)
                ->orderBy('id')
                ->get()
                ->all();
        }
        if ($slip) {
            $slip->payroll_date = $slip->created_at ?? $this->payrollPreparationAuditDate((string) $slip->slip_no);
            $slip->production_sources = $this->storedProductionSources($slip);
            $slip->pricing_sources = $this->savedPricingSources($id);
        }

        return $slip;
    }

    private function payrollPreparationAuditDate(string $slipNo): ?string
    {
        if (! Schema::hasTable('audit_logs')
            || ! Schema::hasColumn('audit_logs', 'module')
            || ! Schema::hasColumn('audit_logs', 'action')
            || ! Schema::hasColumn('audit_logs', 'details')
            || ! Schema::hasColumn('audit_logs', 'created_at')) {
            return null;
        }

        $createdAt = DB::table('audit_logs')
            ->where('module', 'Payroll')
            ->where('action', 'Created')
            ->where('details', "Created payroll slip {$slipNo}")
            ->orderBy('id')
            ->value('created_at');

        return $createdAt === null ? null : (string) $createdAt;
    }

    /** @return array<int, object> */
    private function savedPricingSources(int $payrollSlipId): array
    {
        if (! Schema::hasTable('payroll_source_pricing_snapshots')
            || ! Schema::hasTable('payroll_slip_production_sources')) {
            return [];
        }

        $latestRevisions = DB::table('payroll_source_pricing_snapshots')
            ->select('payroll_slip_production_source_id')
            ->selectRaw('MAX(revision_number) AS revision_number')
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
            ])
            ->all();
    }

    private function syncOtherDeductions(int $slipId, array $items): void
    {
        if (! Schema::hasTable('payroll_deductions')) {
            return;
        }

        DB::table('payroll_deductions')->where('payroll_slip_id', $slipId)->delete();

        $rows = collect($items)
            ->map(function ($item) use ($slipId) {
                $rawAmount = $item['amount'] ?? 0;
                $amount = is_string($rawAmount) ? trim($rawAmount) : (float) $rawAmount;
                if ($amount <= 0) {
                    return null;
                }

                return [
                    'payroll_slip_id' => $slipId,
                    'deduction_type' => trim((string) ($item['type'] ?? 'Other Authorized Deduction')) ?: 'Other Authorized Deduction',
                    'amount' => $amount,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
            })
            ->filter()
            ->values()
            ->all();

        if ($rows) {
            DB::table('payroll_deductions')->insert($rows);
        }
    }

    private function beneficiarySnapshot(array $payload): array
    {
        if (! Schema::hasTable('beneficiaries')) {
            return [
                'beneficiary_name' => $payload['beneficiary_name'] ?? null,
                'beneficiary_code' => $payload['beneficiary_code'] ?? null,
                'beneficiary_contact_number' => $payload['beneficiary_contact_number'] ?? null,
                'beneficiary_address' => $payload['beneficiary_address'] ?? null,
            ];
        }

        $record = null;
        if (! empty($payload['beneficiary_id'])) {
            $record = DB::table('beneficiaries')->where('id', $payload['beneficiary_id'])->first();
        }

        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $contactColumn = $this->beneficiaryContactColumn();

        return [
            'beneficiary_name' => $record->{$nameColumn} ?? ($payload['beneficiary_name'] ?? null),
            'beneficiary_code' => $record->{$codeColumn} ?? ($payload['beneficiary_code'] ?? null),
            'beneficiary_contact_number' => $contactColumn && $record
                ? ($record->{$contactColumn} ?? null)
                : ($payload['beneficiary_contact_number'] ?? null),
            'beneficiary_address' => $record->address ?? ($payload['beneficiary_address'] ?? null),
        ];
    }

    private function beneficiaryContactColumn(): ?string
    {
        if (! Schema::hasTable('beneficiaries')) {
            return null;
        }

        foreach (['contact_number', 'contact_no', 'contact', 'phone', 'mobile_number'] as $column) {
            if (Schema::hasColumn('beneficiaries', $column)) {
                return $column;
            }
        }

        return null;
    }

    private function recordAudit(?int $userId, ?string $userName, string $action, string $description): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $userId = $this->resolveUserId($userId, $userName);
        $values = ['module' => 'Payroll', 'action' => $action];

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
        } catch (\Throwable) {
            // Audit logging should never block payroll saves or submissions.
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
