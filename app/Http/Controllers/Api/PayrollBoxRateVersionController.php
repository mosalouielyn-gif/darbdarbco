<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class PayrollBoxRateVersionController extends Controller
{
    private const USD_PRICE_FIELDS = [
        'class_a_big_hands_usd_price',
        'class_a_small_hands_usd_price',
        'class_a_cps_usd_price',
        'class_b_big_hands_usd_price',
        'class_b_small_hands_usd_price',
        'class_b_cps_usd_price',
        'special_usd_price',
    ];

    private const VERSION_COLUMNS = [
        'version_id',
        'usd_to_php_rate',
        'class_a_big_hands_usd_price',
        'class_a_small_hands_usd_price',
        'class_a_cps_usd_price',
        'class_b_big_hands_usd_price',
        'class_b_small_hands_usd_price',
        'class_b_cps_usd_price',
        'special_usd_price',
        'effective_date',
        'created_by',
        'created_by_name',
        'change_reason',
        'created_at',
    ];

    private const DECIMAL_FIELDS = [
        'usd_to_php_rate',
        ...self::USD_PRICE_FIELDS,
    ];

    public function index(): JsonResponse
    {
        $metadata = $this->versionMetadata();
        $versions = DB::table('payroll_box_rate_versions')
            ->orderByDesc('effective_date')
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->get([...self::VERSION_COLUMNS, 'id'])
            ->map(fn (object $version): array => $this->serializeVersion($version, $metadata))
            ->values();

        return response()->json([
            'data' => $versions,
            'meta' => ['correction_workflow_ready' => $metadata['ready']],
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $manilaToday = now('Asia/Manila')->toDateString();
        $payload = $request->validate(
            $this->validationRules($manilaToday),
            $this->validationMessages(),
            $this->validationAttributes(),
        );
        $creator = $request->user();
        abort_unless($creator instanceof User, 401, 'Authentication is required.');
        $this->assertCorrectionWorkflowReady();

        try {
            $versionId = DB::transaction(function () use ($payload, $creator, $manilaToday): string {
                $effectiveDate = $payload['effective_date'];
                $activeSlot = DB::table('payroll_box_rate_effective_versions')
                    ->where('effective_date', $effectiveDate)
                    ->lockForUpdate()
                    ->first();

                abort_if(
                    $activeSlot !== null
                        || DB::table('payroll_box_rate_versions')->where('effective_date', $effectiveDate)->exists(),
                    409,
                    "A Box Rate Version already exists for {$manilaToday}. Use Correct Rate in Box Rate History.",
                );

                $versionId = (string) Str::uuid();
                DB::table('payroll_box_rate_versions')->insert(
                    $this->versionValues($payload, $creator, $effectiveDate, $payload['change_reason'] ?? null, $versionId),
                );
                DB::table('payroll_box_rate_effective_versions')->insert([
                    'effective_date' => $effectiveDate,
                    'active_version_id' => DB::table('payroll_box_rate_versions')
                        ->where('version_id', $versionId)
                        ->value('id'),
                ]);

                return $versionId;
            }, 3);
        } catch (QueryException $exception) {
            if (! $this->isUniqueConstraintViolation($exception)) {
                throw $exception;
            }

            abort(409, "A Box Rate Version already exists for {$manilaToday}. Use Correct Rate in Box Rate History.");
        }

        $version = DB::table('payroll_box_rate_versions')
            ->where('version_id', $versionId)
            ->first([...self::VERSION_COLUMNS, 'id']);

        abort_if($version === null, 500, 'The box rate version could not be retrieved after it was saved.');

        $metadata = $this->versionMetadata();

        return response()->json([
            'data' => $this->serializeVersion($version, $metadata),
            'meta' => ['correction_workflow_ready' => $metadata['ready']],
        ], 201);
    }

    public function correct(Request $request, string $versionId): JsonResponse
    {
        $payload = $request->validate(
            $this->validationRules(requireChangeReason: true),
            $this->validationMessages(requireChangeReason: true),
            $this->validationAttributes(),
        );
        $creator = $request->user();
        abort_unless($creator instanceof User, 401, 'Authentication is required.');
        $this->assertCorrectionWorkflowReady();

        try {
            $replacementVersionId = DB::transaction(function () use ($payload, $creator, $versionId): string {
                $originalVersion = DB::table('payroll_box_rate_versions')
                    ->where('version_id', $versionId)
                    ->first([...self::VERSION_COLUMNS, 'id']);

                abort_if($originalVersion === null, 404, 'Box rate version not found.');

                $effectiveDate = (string) $originalVersion->effective_date;
                $activeSlot = DB::table('payroll_box_rate_effective_versions')
                    ->where('effective_date', $effectiveDate)
                    ->lockForUpdate()
                    ->first();

                abort_if($activeSlot === null, 409, 'This rate date has no active selection record. Refresh Box Rate History before correcting it.');

                $activeVersionId = $activeSlot->active_version_id === null
                    ? null
                    : (int) $activeSlot->active_version_id;
                $originalVersionId = (int) $originalVersion->id;

                if ($activeVersionId !== null) {
                    abort_if(
                        $activeVersionId !== $originalVersionId,
                        409,
                        'This version has already been superseded. Correct the active version for this effective date.',
                    );
                    $supersededVersionIds = [$originalVersionId];
                } else {
                    $supersededVersionIds = DB::table('payroll_box_rate_versions')
                        ->where('effective_date', $effectiveDate)
                        ->orderBy('id')
                        ->pluck('id')
                        ->map(static fn (mixed $id): int => (int) $id)
                        ->all();
                    abort_if($supersededVersionIds === [], 409, 'No saved rate versions are available for this effective date.');
                }

                $replacementVersionId = (string) Str::uuid();
                DB::table('payroll_box_rate_versions')->insert(
                    $this->versionValues($payload, $creator, $effectiveDate, trim($payload['change_reason']), $replacementVersionId),
                );
                $replacementId = (int) DB::table('payroll_box_rate_versions')
                    ->where('version_id', $replacementVersionId)
                    ->value('id');

                foreach ($supersededVersionIds as $supersededVersionId) {
                    DB::table('payroll_box_rate_version_supersessions')->insert([
                        'superseded_rate_version_id' => $supersededVersionId,
                        'replacement_rate_version_id' => $replacementId,
                        'created_at' => now(),
                    ]);
                }

                DB::table('payroll_box_rate_effective_versions')
                    ->where('effective_date', $effectiveDate)
                    ->update(['active_version_id' => $replacementId]);

                return $replacementVersionId;
            }, 3);
        } catch (QueryException $exception) {
            if (! $this->isUniqueConstraintViolation($exception)) {
                throw $exception;
            }

            abort(409, 'Another correction has already superseded this rate version. Refresh Box Rate History and correct the active version.');
        }

        $version = DB::table('payroll_box_rate_versions')
            ->where('version_id', $replacementVersionId)
            ->first([...self::VERSION_COLUMNS, 'id']);

        abort_if($version === null, 500, 'The corrected box rate version could not be retrieved after it was saved.');

        $metadata = $this->versionMetadata();

        return response()->json([
            'data' => $this->serializeVersion($version, $metadata),
            'meta' => ['correction_workflow_ready' => $metadata['ready']],
        ], 201);
    }

    public function show(string $versionId): JsonResponse
    {
        $version = DB::table('payroll_box_rate_versions')
            ->where('version_id', $versionId)
            ->first([...self::VERSION_COLUMNS, 'id']);

        abort_if($version === null, 404, 'Box rate version not found.');

        $metadata = $this->versionMetadata();

        return response()->json([
            'data' => $this->serializeVersion($version, $metadata),
            'meta' => ['correction_workflow_ready' => $metadata['ready']],
        ]);
    }

    /** @return array<string, array<int, mixed>> */
    private function validationRules(?string $manilaToday = null, bool $requireChangeReason = false): array
    {
        $rules = [
            'usd_to_php_rate' => ['required', 'string', 'decimal:0,8', 'regex:/\A\d{1,10}(?:\.\d{1,8})?\z/', 'gt:0'],
            'change_reason' => $requireChangeReason
                ? ['required', 'string', 'regex:/\S/', 'max:1000']
                : ['nullable', 'string', 'max:1000'],
        ];

        if ($manilaToday !== null) {
            $rules['effective_date'] = ['bail', 'required', 'date_format:Y-m-d', Rule::in([$manilaToday])];
        }

        foreach (self::USD_PRICE_FIELDS as $field) {
            $rules[$field] = ['required', 'string', 'decimal:0,6', 'regex:/\A\d{1,12}(?:\.\d{1,6})?\z/', 'gt:0'];
        }

        return $rules;
    }

    /** @return array<string, string> */
    private function validationMessages(bool $requireChangeReason = false): array
    {
        $messages = [
            'usd_to_php_rate.required' => 'The USD-to-PHP exchange rate is required.',
            'usd_to_php_rate.string' => 'The USD-to-PHP exchange rate must be provided as a decimal string to preserve precision.',
            'usd_to_php_rate.decimal' => 'The USD-to-PHP exchange rate may have up to 8 decimal places.',
            'usd_to_php_rate.regex' => 'The USD-to-PHP exchange rate must be a positive decimal with up to 10 whole digits and 8 decimal places.',
            'usd_to_php_rate.gt' => 'The USD-to-PHP exchange rate must be greater than zero.',
            'effective_date.required' => 'The effective date is required.',
            'effective_date.date_format' => 'The effective date must use the YYYY-MM-DD format.',
            'effective_date.in' => "New Box Rate Versions must use today's date in Asia/Manila. Use Correct Rate to change an existing version.",
            'change_reason.max' => 'The change reason may not exceed 1000 characters.',
            'change_reason.required' => 'A reason is required for a rate correction.',
            'change_reason.regex' => 'Enter a reason for the rate correction.',
        ];

        foreach (self::USD_PRICE_FIELDS as $field) {
            $label = str($field)
                ->replace('_usd_price', '')
                ->replace('_', ' ')
                ->title()
                ->replace(' Cps', ' CPs')
                ->toString();
            $messages["{$field}.required"] = "The {$label} USD price is required.";
            $messages["{$field}.string"] = "The {$label} USD price must be provided as a decimal string to preserve precision.";
            $messages["{$field}.decimal"] = "The {$label} USD price may have up to 6 decimal places.";
            $messages["{$field}.regex"] = "The {$label} USD price must be a positive decimal with up to 12 whole digits and 6 decimal places.";
            $messages["{$field}.gt"] = "The {$label} USD price must be greater than zero.";
        }

        return $messages;
    }

    /** @return array<string, string> */
    private function validationAttributes(): array
    {
        $attributes = [
            'usd_to_php_rate' => 'USD-to-PHP exchange rate',
            'effective_date' => 'effective date',
            'change_reason' => 'change reason',
        ];

        foreach (self::USD_PRICE_FIELDS as $field) {
            $attributes[$field] = str($field)
                ->replace('_usd_price', ' USD price')
                ->replace('_', ' ')
                ->toString();
        }

        return $attributes;
    }

    /** @return array<string, mixed> */
    private function serializeVersion(object $version, array $metadata): array
    {
        $serialized = (array) $version;
        $internalId = (int) $serialized['id'];
        unset($serialized['id']);

        foreach (self::DECIMAL_FIELDS as $field) {
            $serialized[$field] = (string) $serialized[$field];
        }

        $correctionState = 'unavailable';
        $canCorrect = false;

        if ($metadata['ready'] && array_key_exists((string) $serialized['effective_date'], $metadata['active_by_date'])) {
            $activeVersionId = $metadata['active_by_date'][(string) $serialized['effective_date']];
            $correctionState = $activeVersionId === null
                ? 'unresolved'
                : ((int) $activeVersionId === $internalId ? 'active' : 'superseded');
            $canCorrect = in_array($correctionState, ['active', 'unresolved'], true);
        }

        $serialized['correction_state'] = $correctionState;
        $serialized['can_correct'] = $canCorrect;
        $serialized['supersedes_version_ids'] = $metadata['supersedes'][$serialized['version_id']] ?? [];
        $serialized['superseded_by_version_ids'] = $metadata['superseded_by'][$serialized['version_id']] ?? [];

        return $serialized;
    }

    /** @return array{ready: bool, active_by_date: array<string, int|null>, supersedes: array<string, array<int, string>>, superseded_by: array<string, array<int, string>>} */
    private function versionMetadata(): array
    {
        $ready = $this->correctionWorkflowReady();
        if (! $ready) {
            return ['ready' => false, 'active_by_date' => [], 'supersedes' => [], 'superseded_by' => []];
        }

        $activeByDate = DB::table('payroll_box_rate_effective_versions')
            ->get(['effective_date', 'active_version_id'])
            ->mapWithKeys(static fn (object $slot): array => [
                (string) $slot->effective_date => $slot->active_version_id === null ? null : (int) $slot->active_version_id,
            ])
            ->all();
        $supersedes = [];
        $supersededBy = [];

        $relations = DB::table('payroll_box_rate_version_supersessions as supersessions')
            ->join('payroll_box_rate_versions as previous', 'previous.id', '=', 'supersessions.superseded_rate_version_id')
            ->join('payroll_box_rate_versions as replacement', 'replacement.id', '=', 'supersessions.replacement_rate_version_id')
            ->get(['previous.version_id as previous_version_id', 'replacement.version_id as replacement_version_id']);

        foreach ($relations as $relation) {
            $supersedes[$relation->replacement_version_id][] = $relation->previous_version_id;
            $supersededBy[$relation->previous_version_id][] = $relation->replacement_version_id;
        }

        return [
            'ready' => true,
            'active_by_date' => $activeByDate,
            'supersedes' => $supersedes,
            'superseded_by' => $supersededBy,
        ];
    }

    private function correctionWorkflowReady(): bool
    {
        return Schema::hasTable('payroll_box_rate_effective_versions')
            && Schema::hasTable('payroll_box_rate_version_supersessions');
    }

    private function assertCorrectionWorkflowReady(): void
    {
        abort_unless(
            $this->correctionWorkflowReady(),
            503,
            'Safe Box Rate changes are unavailable until the rate supersession migration is deployed.',
        );
    }

    /** @return array<string, mixed> */
    private function versionValues(
        array $payload,
        Authenticatable $creator,
        string $effectiveDate,
        ?string $changeReason,
        string $versionId,
    ): array {
        $creatorName = trim((string) ($creator->getAttribute('full_name') ?? $creator->getAttribute('name') ?? ''));
        abort_if($creatorName === '', 403, 'The Manager/Admin identity could not be recorded.');

        $values = [
            'version_id' => $versionId,
            'usd_to_php_rate' => $payload['usd_to_php_rate'],
            'effective_date' => $effectiveDate,
            'created_by' => (int) $creator->getAuthIdentifier(),
            'created_by_name' => $creatorName,
            'change_reason' => $changeReason,
            'created_at' => now(),
        ];

        foreach (self::USD_PRICE_FIELDS as $field) {
            $values[$field] = $payload[$field];
        }

        return $values;
    }

    private function isUniqueConstraintViolation(QueryException $exception): bool
    {
        $errorInfo = $exception->errorInfo ?? [];
        $driver = DB::connection()->getDriverName();

        return ($driver === 'pgsql' && ($errorInfo[0] ?? null) === '23505')
            || ($driver === 'mysql' && (int) ($errorInfo[1] ?? 0) === 1062)
            || ($driver === 'sqlite' && str_contains((string) ($errorInfo[2] ?? $exception->getMessage()), 'UNIQUE constraint failed'));
    }
}
