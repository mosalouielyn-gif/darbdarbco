<?php

namespace App\Services;

use App\Models\User;
use DomainException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

final class PayrollSourcePricingService
{
    private const CATEGORIES = [
        'class_a_big_hands' => 'class_a_big_hands',
        'class_a_small_hands' => 'class_a_small_hands',
        'class_a_cps' => 'class_a_cps',
        'class_b_big_hands' => 'class_b_big_hands',
        'class_b_small_hands' => 'class_b_small_hands',
        'class_b_cps' => 'class_b_cps',
        'special_product' => 'special',
    ];

    public function __construct(
        private readonly PerHarvestPricingPreviewService $previewService,
        private readonly PerHarvestPricingCalculator $pricingCalculator,
    ) {}

    /**
     * Resolve current source prices, preserving saved snapshots when editing a USD payroll.
     *
     * @param  array<int, array<string, mixed>>  $sources
     * @return array<int, array<string, mixed>>
     */
    public function priceSources(array $sources, ?int $payrollSlipId = null, bool $requireSavedSnapshots = false): array
    {
        $allocationIds = [];
        $savedSnapshots = [];

        if ($payrollSlipId !== null) {
            $allocations = DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $payrollSlipId)
                ->get(['id', 'source_table', 'source_record_id']);
            foreach ($allocations as $allocation) {
                $key = $this->sourceKey((string) $allocation->source_table, (int) $allocation->source_record_id);
                $allocationIds[$key] = (int) $allocation->id;
            }

            $latestRevisions = DB::table('payroll_source_pricing_snapshots')
                ->select('payroll_slip_production_source_id')
                ->selectRaw('MAX(revision_number) AS revision_number')
                ->whereIn('payroll_slip_production_source_id', array_values($allocationIds))
                ->groupBy('payroll_slip_production_source_id');
            $savedSnapshots = DB::table('payroll_source_pricing_snapshots as snapshots')
                ->joinSub($latestRevisions, 'latest', function ($join): void {
                    $join->on('latest.payroll_slip_production_source_id', '=', 'snapshots.payroll_slip_production_source_id')
                        ->on('latest.revision_number', '=', 'snapshots.revision_number');
                })
                ->join('payroll_box_rate_versions as versions', 'versions.id', '=', 'snapshots.payroll_box_rate_version_id')
                ->get(['snapshots.*', 'versions.version_id', 'versions.effective_date'])
                ->keyBy('payroll_slip_production_source_id')
                ->all();
        }

        $pricedSources = [];
        foreach ($sources as $source) {
            $table = (string) $source['source_table'];
            $sourceId = (int) $source['source_record_id'];
            $sourceKey = $this->sourceKey($table, $sourceId);
            $allocationId = $allocationIds[$sourceKey] ?? null;
            $snapshot = $allocationId === null ? null : ($savedSnapshots[$allocationId] ?? null);

            if ($snapshot !== null) {
                $hasAuthorizedSourceCorrection = Schema::hasTable('payroll_source_correction_requests')
                    && DB::table('payroll_source_correction_requests')
                        ->where('payroll_slip_id', $payrollSlipId)
                        ->where('allocation_id', $allocationId)
                        ->where('status', 'source_updated')
                        ->exists();
                $pricedSources[] = $this->previewFromSnapshot(
                    $source,
                    $snapshot,
                    $hasAuthorizedSourceCorrection ? $source['quantities'] : null,
                );

                continue;
            }

            if ($requireSavedSnapshots && $allocationId !== null) {
                throw new DomainException('An existing payroll production source is missing its immutable pricing snapshot. This payroll is blocked from repricing.');
            }

            $quantities = [];
            foreach (self::CATEGORIES as $category => $_snapshotPrefix) {
                $quantities[$category] = (int) $source['quantities'][$category];
            }
            $preview = $this->previewService->preview((string) $source['production_date'], $quantities);
            $pricedSources[] = [
                'source_table' => $table,
                'source_record_id' => $sourceId,
                'source_reference' => (string) $source['source_reference'],
                ...$preview,
                'rate_version_record_id' => (int) $preview['rate_version_record_id'],
            ];
        }

        return $pricedSources;
    }

    /**
     * Persist first snapshots after source allocations have been created in the same transaction.
     *
     * @param  array<int, array<string, mixed>>  $pricedSources
     */
    public function createMissingSnapshots(int $payrollSlipId, array $pricedSources, User $actor, string $calculationRuleId): void
    {
        foreach ($pricedSources as $pricedSource) {
            $allocationId = DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $payrollSlipId)
                ->where('source_table', $pricedSource['source_table'])
                ->where('source_record_id', $pricedSource['source_record_id'])
                ->value('id');

            if ($allocationId === null) {
                throw new DomainException('The payroll production source allocation was not saved; pricing snapshots were not written.');
            }

            $hasSavedSnapshot = DB::table('payroll_source_pricing_snapshots')
                ->where('payroll_slip_production_source_id', $allocationId)
                ->exists();
            if ($hasSavedSnapshot) {
                continue;
            }

            $attributes = [
                'payroll_slip_production_source_id' => (int) $allocationId,
                'revision_number' => 1,
                'source_production_date' => $pricedSource['production_date'],
                'payroll_box_rate_version_id' => $pricedSource['rate_version_record_id'],
                'usd_to_php_rate_snapshot' => $pricedSource['usd_to_php_rate'],
                'source_gross_php' => $pricedSource['source_gross_php_exact'],
                'calculation_rule_id' => $calculationRuleId,
                'created_by' => $actor->getAuthIdentifier(),
                'created_by_name' => (string) ($actor->getAttribute('full_name') ?? $actor->getAttribute('name')),
                'correction_reason' => null,
                'created_at' => now(),
            ];

            foreach (self::CATEGORIES as $category => $snapshotPrefix) {
                $calculation = $pricedSource['categories'][$category];
                $attributes["{$snapshotPrefix}_quantity"] = $calculation['quantity'];
                $attributes["{$snapshotPrefix}_usd_price_snapshot"] = $calculation['usd_price'];
                $attributes["{$snapshotPrefix}_php_unit_rate_snapshot"] = $calculation['php_unit_rate_exact'];
                $attributes["{$snapshotPrefix}_php_earnings"] = $calculation['php_earnings_exact'];
            }

            DB::table('payroll_source_pricing_snapshots')->insert($attributes);
        }
    }

    /**
     * Append new immutable snapshot revisions for Finance-authorized production quantity corrections.
     * The saved rate version, exchange rate, USD prices, production date, and rule remain unchanged.
     *
     * @param  array<int, array<string, mixed>>  $pricedSources
     * @param  array<int, object>  $correctionRequests
     */
    public function appendCorrectedSourceRevisions(
        int $payrollSlipId,
        array $pricedSources,
        array $correctionRequests,
        User $actor,
    ): void {
        foreach ($correctionRequests as $correctionRequest) {
            $pricedSource = collect($pricedSources)->first(
                static fn (array $source): bool => $source['source_table'] === $correctionRequest->source_table
                    && (int) $source['source_record_id'] === (int) $correctionRequest->source_record_id,
            );
            if ($pricedSource === null) {
                throw new DomainException('The corrected production source could not be repriced from its saved rate snapshot.');
            }

            $latestSnapshot = DB::table('payroll_source_pricing_snapshots')
                ->where('payroll_slip_production_source_id', $correctionRequest->allocation_id)
                ->orderByDesc('revision_number')
                ->first();
            if ($latestSnapshot === null
                || (int) $latestSnapshot->payroll_box_rate_version_id !== (int) $pricedSource['rate_version_record_id']
                || (string) $latestSnapshot->source_production_date !== (string) $pricedSource['production_date']
                || (string) $latestSnapshot->calculation_rule_id !== (string) $pricedSource['calculation_rule_id']) {
                throw new DomainException('A source correction cannot change or replace its saved pricing inputs.');
            }

            $attributes = [
                'payroll_slip_production_source_id' => (int) $correctionRequest->allocation_id,
                'revision_number' => (int) $latestSnapshot->revision_number + 1,
                'source_production_date' => $pricedSource['production_date'],
                'payroll_box_rate_version_id' => $pricedSource['rate_version_record_id'],
                'usd_to_php_rate_snapshot' => $pricedSource['usd_to_php_rate'],
                'source_gross_php' => $pricedSource['source_gross_php_exact'],
                'calculation_rule_id' => $pricedSource['calculation_rule_id'],
                'created_by' => $actor->getAuthIdentifier(),
                'created_by_name' => (string) ($actor->getAttribute('full_name') ?? $actor->getAttribute('name')),
                'correction_reason' => 'Finance-authorized production quantity correction: '.(string) $correctionRequest->source_correction_reason,
                'created_at' => now(),
            ];

            foreach (self::CATEGORIES as $category => $snapshotPrefix) {
                $calculation = $pricedSource['categories'][$category];
                $attributes["{$snapshotPrefix}_quantity"] = $calculation['quantity'];
                $attributes["{$snapshotPrefix}_usd_price_snapshot"] = $calculation['usd_price'];
                $attributes["{$snapshotPrefix}_php_unit_rate_snapshot"] = $calculation['php_unit_rate_exact'];
                $attributes["{$snapshotPrefix}_php_earnings"] = $calculation['php_earnings_exact'];
            }

            DB::table('payroll_source_pricing_snapshots')->insert($attributes);
        }
    }

    /** @param array<string, mixed> $source @return array<string, mixed> */
    private function previewFromSnapshot(array $source, object $snapshot, ?array $correctedQuantities = null): array
    {
        $usdPrices = [];
        $quantities = [];
        foreach (self::CATEGORIES as $category => $snapshotPrefix) {
            $usdPrices[$category] = (string) $snapshot->{"{$snapshotPrefix}_usd_price_snapshot"};
            $quantities[$category] = $correctedQuantities === null
                ? (int) $snapshot->{"{$snapshotPrefix}_quantity"}
                : (int) $correctedQuantities[$category];
        }

        if ($correctedQuantities === null) {
            $categories = [];
            foreach (self::CATEGORIES as $category => $snapshotPrefix) {
                $categories[$category] = [
                    'usd_price' => $usdPrices[$category],
                    'quantity' => $quantities[$category],
                    'php_unit_rate_exact' => (string) $snapshot->{"{$snapshotPrefix}_php_unit_rate_snapshot"},
                    'php_earnings_exact' => (string) $snapshot->{"{$snapshotPrefix}_php_earnings"},
                ];
            }
            $sourceGross = (string) $snapshot->source_gross_php;
        } else {
            $calculation = $this->pricingCalculator->calculate((string) $snapshot->usd_to_php_rate_snapshot, $usdPrices, $quantities);
            $categories = $calculation['categories'];
            $sourceGross = $calculation['source_gross_php_exact'];
        }

        return [
            'source_table' => (string) $source['source_table'],
            'source_record_id' => (int) $source['source_record_id'],
            'source_reference' => (string) $source['source_reference'],
            'production_date' => (string) $snapshot->source_production_date,
            'applied_rate_version_id' => (string) $snapshot->version_id,
            'rate_version_record_id' => (int) $snapshot->payroll_box_rate_version_id,
            'rate_effective_date' => (string) $snapshot->effective_date,
            'calculation_rule_id' => (string) $snapshot->calculation_rule_id,
            'usd_to_php_rate' => (string) $snapshot->usd_to_php_rate_snapshot,
            'categories' => $categories,
            'source_gross_php_exact' => $sourceGross,
            'is_final_payable' => false,
        ];
    }

    private function sourceKey(string $table, int $sourceId): string
    {
        return $table.':'.$sourceId;
    }
}
