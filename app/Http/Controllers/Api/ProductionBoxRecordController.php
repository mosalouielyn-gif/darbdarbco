<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ProductionBoxRecordController extends Controller
{
    private const DUPLICATE_PRODUCTION_MESSAGE = 'A Production Boxes record already exists for this beneficiary on this date. Please edit the existing record instead of creating another.';

    public function index(): JsonResponse
    {
        return response()->json($this->records());
    }

    public function store(Request $request): JsonResponse
    {
        $payload = $this->validatedPayload($request, requireProductionDate: false);
        $savedAt = now('Asia/Manila');
        $payload['production_date'] = $savedAt->toDateString();

        $result = DB::transaction(function () use ($payload, $savedAt): array {
            $beneficiary = DB::table('beneficiaries')
                ->where('id', $payload['beneficiary_id'])
                ->lockForUpdate()
                ->first(['id']);

            if (! $beneficiary) {
                throw ValidationException::withMessages([
                    'beneficiary_id' => 'The selected beneficiary is not registered.',
                ]);
            }

            $possibleDuplicates = $this->possibleDuplicatesFor(
                (int) $payload['beneficiary_id'],
                $payload['production_date'],
                $payload['beneficiary_name'],
            );

            if ($possibleDuplicates !== []) {
                return ['possible_duplicates' => $possibleDuplicates];
            }

            $recordValues = $this->recordValues($payload, savedAt: $savedAt);
            $id = DB::table('production_box_records')->insertGetId($recordValues);

            $this->recordAudit(
                $payload['user_id'] ?? null,
                $payload['user_name'] ?? null,
                'Created',
                "Created production box record #{$id} for {$payload['beneficiary_name']}",
            );

            return ['record' => (object) array_merge(['id' => $id], $recordValues)];
        });

        if (array_key_exists('possible_duplicates', $result)) {
            return $this->duplicateProductionResponse($result['possible_duplicates']);
        }

        return response()->json($result['record'], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $payload = $this->validatedPayload($request, requireProductionDate: true);
        $result = DB::transaction(function () use ($id, $payload): array {
            $current = DB::table('production_box_records')
                ->select($this->selectColumns())
                ->where('id', $id)
                ->lockForUpdate()
                ->first();

            if (! $current) {
                return ['not_found' => true];
            }

            if (! Schema::hasTable('payroll_slip_production_sources')
                || ! Schema::hasColumn('payroll_slip_production_sources', 'payroll_slip_id')
                || ! Schema::hasColumn('payroll_slip_production_sources', 'source_table')
                || ! Schema::hasColumn('payroll_slip_production_sources', 'source_record_id')) {
                return ['tracking_unavailable' => true];
            }

            $isAllocated = DB::table('payroll_slip_production_sources')
                ->where('source_table', 'production_box_records')
                ->where('source_record_id', $id)
                ->exists();

            $hasLegacyPayrollReference = Schema::hasTable('payroll_slips')
                && Schema::hasColumn('payroll_slips', 'production_box_record_id')
                && DB::table('payroll_slips')->where('production_box_record_id', $id)->exists();

            if ($isAllocated || $hasLegacyPayrollReference) {
                return ['payroll_linked' => true];
            }

            $beneficiaryIds = array_values(array_unique(array_filter([
                $current->beneficiary_id === null ? null : (int) $current->beneficiary_id,
                (int) $payload['beneficiary_id'],
            ])));
            sort($beneficiaryIds);

            $lockedBeneficiaryIds = DB::table('beneficiaries')
                ->whereIn('id', $beneficiaryIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->pluck('id')
                ->map(fn ($beneficiaryId): int => (int) $beneficiaryId)
                ->all();

            if (! in_array((int) $payload['beneficiary_id'], $lockedBeneficiaryIds, true)) {
                throw ValidationException::withMessages([
                    'beneficiary_id' => 'The selected beneficiary is not registered.',
                ]);
            }

            $businessKeyChanged = (int) ($current->beneficiary_id ?? 0) !== (int) $payload['beneficiary_id']
                || substr((string) $current->production_date, 0, 10) !== substr($payload['production_date'], 0, 10);

            if ($businessKeyChanged) {
                $possibleDuplicates = $this->possibleDuplicatesFor(
                    (int) $payload['beneficiary_id'],
                    $payload['production_date'],
                    $payload['beneficiary_name'],
                    exceptId: $id,
                );

                if ($possibleDuplicates !== []) {
                    return ['possible_duplicates' => $possibleDuplicates];
                }
            }

            $values = $this->recordValues($payload, false);
            DB::table('production_box_records')->where('id', $id)->update($values);
            $this->recordFieldChangeAudit($current, $values, $payload, $id);

            return ['record' => (object) array_merge((array) $current, $values)];
        });

        if (array_key_exists('possible_duplicates', $result)) {
            return $this->duplicateProductionResponse($result['possible_duplicates']);
        }

        if ($result['tracking_unavailable'] ?? false) {
            abort(503, 'Payroll source tracking is unavailable. The production record cannot be safely edited.');
        }

        if ($result['payroll_linked'] ?? false) {
            return response()->json([
                'message' => 'This production record is already used in payroll and cannot be directly edited.',
            ], 409);
        }

        abort_if($result['not_found'] ?? false, 404, 'Production box record not found.');

        return response()->json($result['record']);
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
        ]);

        $result = DB::transaction(function () use ($id, $payload): array {
            $record = DB::table('production_box_records')
                ->where('id', $id)
                ->lockForUpdate()
                ->first($this->selectColumns());

            if (! $record) {
                return ['not_found' => true];
            }

            if (! Schema::hasTable('payroll_slip_production_sources')
                || ! Schema::hasColumn('payroll_slip_production_sources', 'payroll_slip_id')
                || ! Schema::hasColumn('payroll_slip_production_sources', 'source_table')
                || ! Schema::hasColumn('payroll_slip_production_sources', 'source_record_id')) {
                return ['tracking_unavailable' => true];
            }

            $isAllocated = DB::table('payroll_slip_production_sources')
                ->where('source_table', 'production_box_records')
                ->where('source_record_id', $id)
                ->exists();

            $hasLegacyPayrollReference = Schema::hasTable('payroll_slips')
                && Schema::hasColumn('payroll_slips', 'production_box_record_id')
                && DB::table('payroll_slips')->where('production_box_record_id', $id)->exists();

            if ($isAllocated || $hasLegacyPayrollReference) {
                return ['payroll_linked' => true];
            }

            if (DB::table('production_box_records')->where('id', $id)->delete() !== 1) {
                return ['not_found' => true];
            }

            $recordReference = trim((string) ($record->record_no ?? ''));
            if ($recordReference === '') {
                $recordReference = "Production record #{$id}";
            }

            $beneficiaryReference = $record->beneficiary_id === null
                ? 'unknown beneficiary'
                : "beneficiary ID {$record->beneficiary_id}";

            $this->recordAudit(
                $payload['user_id'] ?? null,
                $payload['user_name'] ?? null,
                'Deleted',
                "Deleted production box record {$recordReference} (record ID {$id}) for {$beneficiaryReference}",
            );

            return ['deleted' => true];
        });

        if ($result['not_found'] ?? false) {
            abort(404, 'Production box record not found.');
        }

        if ($result['tracking_unavailable'] ?? false) {
            abort(503, 'Payroll source tracking is unavailable. The production record cannot be safely deleted.');
        }

        if ($result['payroll_linked'] ?? false) {
            return response()->json([
                'message' => 'This production record cannot be deleted because it is already linked to a payroll slip.',
            ], 409);
        }

        return response()->json(['message' => 'Production record deleted successfully.']);
    }

    private function records(): array
    {
        if (! Schema::hasTable('production_box_records')) {
            return [];
        }

        return DB::table('production_box_records')
            ->select($this->selectColumns())
            ->orderByDesc('production_date')
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->all();
    }

    private function findRecord(int $id): ?object
    {
        return DB::table('production_box_records')
            ->select($this->selectColumns())
            ->where('id', $id)
            ->first();
    }

    private function selectColumns(): array
    {
        $columns = [
            'id',
            'record_no',
            'production_date',
            'beneficiary_id',
            'class_a_big_hands',
            'class_a_small_hands',
            'class_a_cps',
            'class_b_big_hands',
            'class_b_small_hands',
            'class_b_cps',
            'special_product',
            'created_by',
            'created_at',
            'updated_at',
        ];

        if (Schema::hasColumn('production_box_records', 'beneficiary_name')) {
            $columns[] = 'beneficiary_name';
        }

        return $columns;
    }

    private function validatedPayload(Request $request, bool $requireProductionDate): array
    {
        $rules = [
            'beneficiary_id' => ['required', 'integer', Rule::exists('beneficiaries', 'id')],
            'class_a_big_hands' => ['required', 'integer', 'min:0'],
            'class_a_small_hands' => ['required', 'integer', 'min:0'],
            'class_a_cps' => ['required', 'integer', 'min:0'],
            'class_b_big_hands' => ['required', 'integer', 'min:0'],
            'class_b_small_hands' => ['required', 'integer', 'min:0'],
            'class_b_cps' => ['required', 'integer', 'min:0'],
            'special_product' => ['required', 'integer', 'min:0'],
            'user_id' => ['nullable', 'integer'],
            'user_name' => ['nullable', 'string', 'max:255'],
            'edit_reason' => ['nullable', 'string'],
        ];

        if ($requireProductionDate) {
            $rules['production_date'] = ['required', 'date'];
        }

        $payload = $request->validate($rules, [
            'beneficiary_id.required' => 'Select a registered beneficiary.',
            'beneficiary_id.integer' => 'Select a valid registered beneficiary.',
            'beneficiary_id.exists' => 'The selected beneficiary is not registered.',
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

        return $payload;
    }

    private function possibleDuplicatesFor(
        int $beneficiaryId,
        string $productionDate,
        string $beneficiaryName,
        ?int $exceptId = null,
    ): array {
        $columns = [
            'id',
            'production_date',
            'class_a_big_hands',
            'class_a_small_hands',
            'class_a_cps',
            'class_b_big_hands',
            'class_b_small_hands',
            'class_b_cps',
            'special_product',
        ];

        if (Schema::hasColumn('production_box_records', 'record_no')) {
            $columns[] = 'record_no';
        }

        return DB::table('production_box_records')
            ->where('beneficiary_id', $beneficiaryId)
            ->where('production_date', $productionDate)
            ->when($exceptId !== null, fn ($query) => $query->where('id', '<>', $exceptId))
            ->orderBy('id')
            ->get($columns)
            ->map(fn (object $record): array => array_merge((array) $record, [
                'beneficiary_id' => $beneficiaryId,
                'beneficiary_name' => $beneficiaryName,
            ]))
            ->all();
    }

    private function duplicateProductionResponse(array $duplicates): JsonResponse
    {
        return response()->json([
            'code' => 'production_record_already_exists',
            'message' => self::DUPLICATE_PRODUCTION_MESSAGE,
            'possible_duplicates' => $duplicates,
        ], 409);
    }

    private function recordValues(array $payload, bool $creating = true, ?Carbon $savedAt = null): array
    {
        $savedAt ??= now('Asia/Manila');
        $timestamp = $savedAt->toDateTimeString();
        $createdBy = $this->resolveUserId($payload['user_id'] ?? null, $payload['user_name'] ?? null);
        $values = [
            'production_date' => $payload['production_date'],
            'beneficiary_id' => (int) $payload['beneficiary_id'],
            'class_a_big_hands' => $payload['class_a_big_hands'],
            'class_a_small_hands' => $payload['class_a_small_hands'],
            'class_a_cps' => $payload['class_a_cps'],
            'class_b_big_hands' => $payload['class_b_big_hands'],
            'class_b_small_hands' => $payload['class_b_small_hands'],
            'class_b_cps' => $payload['class_b_cps'],
            'special_product' => $payload['special_product'],
            'updated_at' => $timestamp,
        ];

        if (Schema::hasColumn('production_box_records', 'beneficiary_name')) {
            $values['beneficiary_name'] = $payload['beneficiary_name'];
        }

        if ($creating) {
            $values['record_no'] = $this->nextRecordNo();
            $values['created_by'] = $createdBy;
            $values['created_at'] = $timestamp;
        }

        return $values;
    }

    private function nextRecordNo(): string
    {
        return 'PBR-'.now()->format('Ymd-His').'-'.random_int(100, 999);
    }

    private function recordAudit(?int $userId, ?string $userName, string $action, string $description): void
    {
        if (! Schema::hasTable('audit_logs')) {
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
        } catch (\Throwable) {
            // Audit logging should never block production box record saves.
        }
    }

    private function recordFieldChangeAudit(object $current, array $values, array $payload, int $id): void
    {
        $reason = trim((string) ($payload['edit_reason'] ?? 'No reason provided.'));
        $changes = [];

        foreach ($this->auditFieldLabels() as $field => $label) {
            if (! array_key_exists($field, $values)) {
                continue;
            }

            $previous = $current->{$field} ?? null;
            $updated = $values[$field] ?? null;
            if ((string) $previous === (string) $updated) {
                continue;
            }

            $changes[] = "Field changed: {$label}; Previous value: {$previous}; Updated value: {$updated}";
        }

        $details = count($changes) > 0
            ? implode(' | ', $changes)
            : 'No field value changed';

        $this->recordAudit(
            $payload['user_id'] ?? null,
            $payload['user_name'] ?? null,
            'Updated',
            "Production record #{$id}; {$details}; Reason for editing: {$reason}",
        );
    }

    private function auditFieldLabels(): array
    {
        return [
            'production_date' => 'Production Date',
            'beneficiary_id' => 'Beneficiary ID',
            'beneficiary_name' => 'Beneficiary Name',
            'class_a_big_hands' => 'Class A Big Hands',
            'class_a_small_hands' => 'Class A Small Hands',
            'class_a_cps' => 'Class A CPs',
            'class_b_big_hands' => 'Class B Big Hands',
            'class_b_small_hands' => 'Class B Small Hands',
            'class_b_cps' => 'Class B CPs',
            'special_product' => 'Special Product',
        ];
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
