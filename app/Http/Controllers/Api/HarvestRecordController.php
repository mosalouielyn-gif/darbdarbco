<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HarvestRecordController extends Controller
{
    private const DUPLICATE_HARVEST_MESSAGE = 'A harvest record already exists for this beneficiary on this date. Use Edit on the existing record to make corrections.';

    public function index(): JsonResponse
    {
        return response()->json($this->records());
    }

    public function store(Request $request): JsonResponse
    {
        $payload = $this->validatedPayload($request);
        $submission = DB::transaction(function () use ($payload): ?array {
            $beneficiary = DB::table('beneficiaries')
                ->where('id', $payload['beneficiary_id'])
                ->lockForUpdate()
                ->first();

            if (! $beneficiary) {
                throw ValidationException::withMessages([
                    'beneficiary_id' => 'Select a valid registered beneficiary.',
                ]);
            }

            $harvester = $this->activeHarvester((int) $payload['harvester_id']);

            $recordedAt = now('Asia/Manila');
            $harvestDate = $recordedAt->toDateString();
            $duplicateExists = DB::table('harvest_records')
                ->where('beneficiary_id', $payload['beneficiary_id'])
                ->where('harvest_date', $harvestDate)
                ->exists();

            if ($duplicateExists) {
                return null;
            }

            $recordValues = $this->recordValues(
                $payload,
                harvesterId: (int) $harvester->id,
                harvesterName: (string) $harvester->full_name,
                recordedAt: $recordedAt,
            );
            $id = DB::table('harvest_records')->insertGetId($recordValues);

            return ['id' => $id, 'record_values' => $recordValues];
        });

        if ($submission === null) {
            return $this->duplicateHarvestResponse();
        }

        $id = $submission['id'];
        $recordValues = $submission['record_values'];

        $this->recordAudit(
            $payload['user_id'] ?? null,
            $payload['user_name'] ?? null,
            'Created',
            "Created harvest record #{$id} for {$payload['beneficiary_name']}",
        );

        return response()->json((object) array_merge(['id' => $id], $recordValues), 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $payload = $this->validatedPayload($request);

        $duplicateExists = DB::transaction(function () use ($id, $payload): bool {
            $current = DB::table('harvest_records')
                ->where('id', $id)
                ->lockForUpdate()
                ->first();

            if ($current === null) {
                return false;
            }

            if ((int) ($current->beneficiary_id ?? 0) !== (int) $payload['beneficiary_id']) {
                $beneficiary = DB::table('beneficiaries')
                    ->where('id', $payload['beneficiary_id'])
                    ->lockForUpdate()
                    ->first();

                if (! $beneficiary) {
                    throw ValidationException::withMessages([
                        'beneficiary_id' => 'Select a valid registered beneficiary.',
                    ]);
                }

                $duplicateExists = DB::table('harvest_records')
                    ->where('beneficiary_id', $payload['beneficiary_id'])
                    ->where('harvest_date', $current->harvest_date)
                    ->where('id', '<>', $id)
                    ->exists();

                if ($duplicateExists) {
                    return true;
                }
            }

            $harvesterValues = $this->harvesterValuesForUpdate($payload, $current);

            DB::table('harvest_records')->where('id', $id)->update($this->recordValues(
                $payload,
                creating: false,
                harvesterId: $harvesterValues['id'],
                harvesterName: $harvesterValues['name'],
            ));

            return false;
        });

        if ($duplicateExists) {
            return $this->duplicateHarvestResponse();
        }

        $record = $this->findRecord($id);
        $this->recordAudit(
            $payload['user_id'] ?? null,
            $payload['user_name'] ?? null,
            'Updated',
            "Updated harvest record #{$id} for {$payload['beneficiary_name']}",
        );

        return response()->json($record);
    }

    private function duplicateHarvestResponse(): JsonResponse
    {
        return response()->json(['message' => self::DUPLICATE_HARVEST_MESSAGE], 409);
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $request->validate([
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        $actor = $request->user();
        abort_if($actor === null, 401);

        try {
            $result = DB::transaction(function () use ($id, $actor): array {
                if (! Schema::hasTable('harvest_records')) {
                    return ['not_found' => true];
                }

                $record = DB::table('harvest_records')
                    ->where('id', $id)
                    ->lockForUpdate()
                    ->first();

                if (! $record) {
                    return ['not_found' => true];
                }

                if (! Schema::hasTable('payroll_slip_production_sources')
                    || ! Schema::hasColumn('payroll_slip_production_sources', 'payroll_slip_id')
                    || ! Schema::hasColumn('payroll_slip_production_sources', 'source_table')
                    || ! Schema::hasColumn('payroll_slip_production_sources', 'source_record_id')
                    || ! Schema::hasTable('payroll_slips')) {
                    return ['tracking_unavailable' => true];
                }

                $hasRequiredAuditFields = Schema::hasTable('audit_logs')
                    && Schema::hasColumn('audit_logs', 'user_id')
                    && Schema::hasColumn('audit_logs', 'module')
                    && Schema::hasColumn('audit_logs', 'action')
                    && (Schema::hasColumn('audit_logs', 'description') || Schema::hasColumn('audit_logs', 'details'))
                    && (Schema::hasColumn('audit_logs', 'logged_at') || Schema::hasColumn('audit_logs', 'created_at'));

                if (! $hasRequiredAuditFields) {
                    return ['audit_unavailable' => true];
                }

                $isPayrollSource = DB::table('payroll_slip_production_sources')
                    ->where('source_table', 'harvest_records')
                    ->where('source_record_id', $id)
                    ->exists();

                $hasLegacyPayrollReference = Schema::hasColumn('payroll_slips', 'harvest_record_id')
                    && DB::table('payroll_slips')->where('harvest_record_id', $id)->exists();

                if ($isPayrollSource || $hasLegacyPayrollReference) {
                    return ['linked' => true];
                }

                try {
                    $deletedCount = DB::table('harvest_records')->where('id', $id)->delete();
                } catch (QueryException $exception) {
                    if (in_array($exception->errorInfo[0] ?? null, ['23000', '23503'], true)) {
                        return ['linked' => true];
                    }

                    throw $exception;
                }

                if ($deletedCount !== 1) {
                    return ['not_found' => true];
                }

                $beneficiaryReference = $record->beneficiary_id === null
                    ? 'beneficiary reference unavailable'
                    : "beneficiary ID {$record->beneficiary_id}";
                $harvesterReference = $record->harvester_id === null
                    ? 'harvester reference unavailable'
                    : "harvester ID {$record->harvester_id}";

                try {
                    $this->recordAudit(
                        (int) $actor->id,
                        $actor->name,
                        'Deleted',
                        "Deleted harvest record #{$id} ({$beneficiaryReference}, {$harvesterReference}, harvest date {$record->harvest_date})",
                        required: true,
                    );
                } catch (\Throwable $exception) {
                    throw new \RuntimeException('Harvest deletion audit write failed.', previous: $exception);
                }

                return ['deleted' => true];
            }, 3);
        } catch (\RuntimeException $exception) {
            if ($exception->getMessage() === 'Harvest deletion audit write failed.') {
                return response()->json([
                    'message' => 'Audit logging failed. The harvest record was not deleted.',
                ], 503);
            }

            throw $exception;
        }

        if ($result['not_found'] ?? false) {
            abort(404, 'Harvest record not found.');
        }

        if ($result['tracking_unavailable'] ?? false) {
            abort(503, 'Payroll source tracking is unavailable. The harvest record cannot be safely deleted.');
        }

        if ($result['audit_unavailable'] ?? false) {
            abort(503, 'Audit logging is unavailable. The harvest record cannot be safely deleted.');
        }

        if ($result['linked'] ?? false) {
            return response()->json([
                'message' => 'This harvest record cannot be deleted because it is linked to another record.',
            ], 409);
        }

        return response()->json(['message' => 'Harvest record deleted successfully.']);
    }

    private function records(): array
    {
        if (! Schema::hasTable('harvest_records')) {
            return [];
        }

        return DB::table('harvest_records')
            ->select([
                'id',
                'harvest_date',
                'beneficiary_id',
                'beneficiary_name',
                'harvester_id',
                'harvester_name',
                'buligs_11_weeks',
                'buligs_12_weeks',
                'buligs_13_weeks',
                'buligs_14_weeks',
                'total_buligs',
                'created_by',
                'created_at',
                'updated_at',
            ])
            ->orderByDesc('harvest_date')
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->all();
    }

    private function findRecord(int $id): ?object
    {
        return DB::table('harvest_records')->where('id', $id)->first();
    }

    private function validatedPayload(Request $request): array
    {
        $payload = $request->validate([
            'beneficiary_id' => ['required', 'integer', Rule::exists('beneficiaries', 'id')],
            'harvester_id' => $request->isMethod('post')
                ? ['required', 'integer']
                : ['sometimes', 'nullable', 'integer'],
            'buligs_11_weeks' => ['required', 'integer', 'min:0'],
            'buligs_12_weeks' => ['required', 'integer', 'min:0'],
            'buligs_13_weeks' => ['required', 'integer', 'min:0'],
            'buligs_14_weeks' => ['required', 'integer', 'min:0'],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ], [
            'beneficiary_id.required' => 'Select a registered beneficiary.',
            'beneficiary_id.integer' => 'Select a valid registered beneficiary.',
            'beneficiary_id.exists' => 'The selected beneficiary is not registered.',
            'harvester_id.required' => 'Select an active registered harvester.',
            'harvester_id.integer' => 'Select a valid registered harvester.',
        ]);

        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $beneficiaryName = DB::table('beneficiaries')
            ->where('id', $payload['beneficiary_id'])
            ->value($nameColumn);

        if (! is_string($beneficiaryName) || trim($beneficiaryName) === '') {
            throw ValidationException::withMessages([
                'beneficiary_id' => 'Select a valid registered beneficiary.',
            ]);
        }

        $payload['beneficiary_name'] = $beneficiaryName;

        $payload['total_buligs'] = $payload['buligs_11_weeks']
            + $payload['buligs_12_weeks']
            + $payload['buligs_13_weeks']
            + $payload['buligs_14_weeks'];

        return $payload;
    }

    /**
     * @return array{id: int|null, name: string|null}
     */
    private function harvesterValuesForUpdate(array $payload, object $current): array
    {
        $currentHarvesterId = isset($current->harvester_id) ? (int) $current->harvester_id : null;
        $requestedHarvesterId = $payload['harvester_id'] ?? null;

        if ($requestedHarvesterId === null || (int) $requestedHarvesterId === $currentHarvesterId) {
            return [
                'id' => $currentHarvesterId,
                'name' => isset($current->harvester_name) ? (string) $current->harvester_name : null,
            ];
        }

        $harvester = $this->activeHarvester((int) $requestedHarvesterId);

        return [
            'id' => (int) $harvester->id,
            'name' => (string) $harvester->full_name,
        ];
    }

    private function activeHarvester(int $id): object
    {
        $harvester = DB::table('harvesters')
            ->where('id', $id)
            ->lockForUpdate()
            ->first();

        if (! $harvester || ! (bool) $harvester->is_active || trim((string) $harvester->full_name) === '') {
            throw ValidationException::withMessages([
                'harvester_id' => 'Select an active registered harvester.',
            ]);
        }

        return $harvester;
    }

    private function recordValues(
        array $payload,
        bool $creating = true,
        ?Carbon $recordedAt = null,
        ?int $harvesterId = null,
        ?string $harvesterName = null,
    ): array {
        $createdBy = $this->resolveUserId($payload['user_id'] ?? null, $payload['user_name'] ?? null);
        $timestamp = $creating ? ($recordedAt ?? now('Asia/Manila')) : now();
        $values = [
            'beneficiary_id' => (int) $payload['beneficiary_id'],
            'beneficiary_name' => $payload['beneficiary_name'],
            'harvester_id' => $harvesterId,
            'harvester_name' => $harvesterName,
            'buligs_11_weeks' => $payload['buligs_11_weeks'],
            'buligs_12_weeks' => $payload['buligs_12_weeks'],
            'buligs_13_weeks' => $payload['buligs_13_weeks'],
            'buligs_14_weeks' => $payload['buligs_14_weeks'],
            'total_buligs' => $payload['total_buligs'],
            'updated_at' => $timestamp,
        ];

        if ($creating) {
            $values['harvest_date'] = $timestamp->toDateString();
            $values['created_by'] = $createdBy;
            $values['created_at'] = $timestamp;
        }

        return $values;
    }

    private function recordAudit(?int $userId, ?string $userName, string $action, string $description, bool $required = false): void
    {
        if (! Schema::hasTable('audit_logs')) {
            if ($required) {
                throw new \RuntimeException('The audit log table is unavailable.');
            }

            return;
        }

        $userId = $this->resolveUserId($userId, $userName);
        $values = [
            'module' => 'Production',
            'action' => $action,
        ];

        if (Schema::hasColumn('audit_logs', 'status')) {
            $values['status'] = 'Completed';
        }

        if (Schema::hasColumn('audit_logs', 'user_id')) {
            $values['user_id'] = $userId ?: DB::table('users')->value('id');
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

        if (Schema::hasColumn('audit_logs', 'logged_at')) {
            $values['logged_at'] = now();
        }

        if (Schema::hasColumn('audit_logs', 'created_at')) {
            $values['created_at'] = now();
        }

        if (Schema::hasColumn('audit_logs', 'updated_at')) {
            $values['updated_at'] = now();
        }

        try {
            DB::table('audit_logs')->insert($values);
        } catch (\Throwable $exception) {
            if ($required) {
                throw $exception;
            }

            // Audit logging should never block the production record save.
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
