<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class BeneficiaryController extends Controller
{
    public function storeBatch(Request $request): JsonResponse
    {
        $entries = $request->input('entries');
        if (is_array($entries)) {
            foreach ($entries as $index => $entry) {
                if (is_array($entry) && is_string($entry['code'] ?? null)) {
                    $entries[$index]['code'] = trim($entry['code']);
                }
            }
            $request->merge(['entries' => $entries]);
        }

        $validated = $request->validate([
            'entries' => ['required', 'array', 'min:1'],
            'entries.*' => ['required', 'array:code,first_name,middle_name,last_name,contact_number,address,active'],
            'entries.*.code' => ['required', 'string', 'max:255'],
            'entries.*.first_name' => ['required', 'string', 'max:120'],
            'entries.*.middle_name' => ['nullable', 'string', 'max:120', 'regex:/^\p{L}\p{M}*\.?$/u'],
            'entries.*.last_name' => ['required', 'string', 'max:120'],
            'entries.*.contact_number' => ['nullable', 'string', 'max:255'],
            'entries.*.address' => ['nullable', 'string'],
            'entries.*.active' => ['required', 'boolean'],
        ]);

        $columns = Schema::getColumnListing('beneficiaries');
        $codeColumn = in_array('code', $columns, true) ? 'code' : 'beneficiary_code';
        $nameColumn = in_array('full_name', $columns, true) ? 'full_name' : 'name';
        $activeColumn = in_array('is_active', $columns, true) ? 'is_active' : 'active';
        $contactColumn = collect(['contact_number', 'contact_no', 'contact', 'phone', 'mobile_number'])
            ->first(fn (string $column): bool => in_array($column, $columns, true));

        if (! in_array($codeColumn, $columns, true)
            || ! in_array($nameColumn, $columns, true)
            || ! in_array($activeColumn, $columns, true)
            || ! in_array('first_name', $columns, true)
            || ! in_array('middle_name', $columns, true)
            || ! in_array('last_name', $columns, true)) {
            throw ValidationException::withMessages([
                'entries' => 'Beneficiary structured-name storage is unavailable. Apply the approved schema changes before registering records.',
            ]);
        }

        $preparedEntries = [];
        $errors = [];
        foreach ($validated['entries'] as $index => $entry) {
            $firstName = $this->normalizeNamePart($entry['first_name']);
            $middleName = $this->normalizeMiddleInitial($entry['middle_name'] ?? null, null);
            $lastName = $this->normalizeNamePart($entry['last_name']);
            $fullName = implode(' ', array_filter(
                [$firstName, $middleName ?? '', $lastName],
                static fn (string $part): bool => $part !== '',
            ));

            if (Str::length($fullName) > 120) {
                $errors["entries.{$index}.last_name"][] = 'The combined name must not exceed 120 characters.';
            }

            $preparedEntries[] = [
                'index' => $index,
                'code' => $entry['code'],
                'full_name' => $fullName,
                'first_name' => $firstName,
                'middle_name' => $middleName,
                'last_name' => $lastName,
                'contact_number' => isset($entry['contact_number']) ? trim($entry['contact_number']) : null,
                'address' => isset($entry['address']) ? trim($entry['address']) : null,
                'active' => $entry['active'],
            ];
        }

        $indicesByCode = [];
        foreach ($preparedEntries as $entry) {
            $indicesByCode['code:'.$entry['code']][] = $entry['index'];
        }
        foreach ($indicesByCode as $indices) {
            if (count($indices) > 1) {
                foreach ($indices as $index) {
                    $errors["entries.{$index}.code"][] = 'This code is duplicated in the submitted batch.';
                }
            }
        }

        $existingCodes = DB::table('beneficiaries')
            ->whereIn($codeColumn, array_column($preparedEntries, 'code'))
            ->pluck($codeColumn)
            ->all();
        foreach ($existingCodes as $existingCode) {
            foreach ($indicesByCode['code:'.(string) $existingCode] ?? [] as $index) {
                $errors["entries.{$index}.code"][] = 'This code is already assigned to another beneficiary.';
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }

        $actor = $request->user();
        abort_unless($actor, 403, 'The authenticated user could not be verified.');
        $timestamp = now();

        $createdIds = DB::transaction(function () use ($preparedEntries, $columns, $codeColumn, $nameColumn, $activeColumn, $contactColumn, $timestamp): array {
            $createdIds = [];

            foreach ($preparedEntries as $entry) {
                $values = [
                    $codeColumn => $entry['code'],
                    $nameColumn => $entry['full_name'],
                    'first_name' => $entry['first_name'],
                    'middle_name' => $entry['middle_name'],
                    'last_name' => $entry['last_name'],
                    $activeColumn => $entry['active'],
                ];
                if ($contactColumn !== null) {
                    $values[$contactColumn] = $entry['contact_number'];
                }
                if (in_array('address', $columns, true)) {
                    $values['address'] = $entry['address'];
                }
                if (in_array('created_at', $columns, true)) {
                    $values['created_at'] = $timestamp;
                }
                if (in_array('updated_at', $columns, true)) {
                    $values['updated_at'] = $timestamp;
                }

                try {
                    $createdIds[] = DB::table('beneficiaries')->insertGetId($values);
                } catch (QueryException $exception) {
                    if (! $this->isUniqueConstraintViolation($exception)) {
                        throw $exception;
                    }

                    throw ValidationException::withMessages([
                        "entries.{$entry['index']}.code" => 'This code is already assigned to another beneficiary.',
                    ]);
                }
            }

            return $createdIds;
        });

        $createdRecords = [];
        foreach ($createdIds as $id) {
            $beneficiary = $this->findBeneficiary((int) $id);
            $createdRecords[] = $beneficiary;
            $this->recordAudit([
                'admin_id' => (int) $actor->getAuthIdentifier(),
                'admin_name' => (string) ($actor->name ?? ''),
            ], 'Created', "Created beneficiary {$beneficiary->name}");
        }

        return response()->json([
            'created_count' => count($createdRecords),
            'records' => $createdRecords,
        ], 201);
    }

    public function store(Request $request): JsonResponse
    {
        $payload = $this->withStructuredName($this->validatedPayload($request));
        $id = DB::table('beneficiaries')->insertGetId($this->values($payload, true));
        $beneficiary = $this->findBeneficiary($id);
        $this->recordAudit($payload, 'Created', "Created beneficiary {$beneficiary->name}");

        return response()->json($beneficiary, 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $existing = $this->findBeneficiary($id);
        abort_if(! $existing, 404, 'Beneficiary not found.');

        $payload = $this->withStructuredName($this->validatedPayload($request, $id), $existing);
        $values = $this->values($payload, false);
        if (! $this->hasBeneficiaryChanges($existing, $values)) {
            unset($values['updated_at']);
        }

        DB::table('beneficiaries')->where('id', $id)->update($values);
        $beneficiary = $this->findBeneficiary($id);
        $this->recordAudit($payload, 'Updated', "Updated beneficiary {$beneficiary->name}");

        return response()->json($beneficiary);
    }

    public function status(Request $request, int $id): JsonResponse
    {
        abort_if(! DB::table('beneficiaries')->where('id', $id)->exists(), 404, 'Beneficiary not found.');

        $payload = $request->validate([
            'active' => ['required', 'boolean'],
            'admin_id' => ['nullable', 'integer'],
            'admin_name' => ['nullable', 'string', 'max:255'],
            'remarks' => ['nullable', 'string'],
        ]);

        DB::table('beneficiaries')->where('id', $id)->update($this->withUpdatedTimestamp([
            $this->activeColumn() => $payload['active'],
        ]));

        $beneficiary = $this->findBeneficiary($id);
        $action = $payload['active'] ? 'Activated' : 'Deactivated';
        $this->recordAudit($payload, $action, "{$action} beneficiary {$beneficiary->name}");

        return response()->json($beneficiary);
    }

    private function validatedPayload(Request $request, ?int $ignoreId = null): array
    {
        $codeRules = $ignoreId === null
            ? ['required', 'string', 'max:255']
            : ['sometimes', 'required', 'string', 'max:255'];
        $codeRules[] = Rule::unique('beneficiaries', $this->codeColumn())->ignore($ignoreId);

        return $request->validate([
            'code' => $codeRules,
            'name' => ['required', 'string', 'max:255'],
            'first_name' => ['nullable', 'string', 'max:120'],
            'middle_name' => ['nullable', 'string', 'max:120'],
            'last_name' => ['nullable', 'string', 'max:120'],
            'name_review_confirmed' => ['sometimes', 'boolean'],
            'contact_number' => ['nullable', 'string', 'max:255'],
            'address' => ['nullable', 'string'],
            'active' => ['required', 'boolean'],
            'admin_id' => ['nullable', 'integer'],
            'admin_name' => ['nullable', 'string', 'max:255'],
            'remarks' => ['nullable', 'string'],
        ]);
    }

    private function values(array $payload, bool $creating): array
    {
        $values = [
            $this->nameColumn() => $payload['name'],
            $this->activeColumn() => $payload['active'],
        ];

        $values = $this->withUpdatedTimestamp($values);

        if (Schema::hasColumn('beneficiaries', $this->codeColumn()) && array_key_exists('code', $payload)) {
            $values[$this->codeColumn()] = trim($payload['code']);
        }

        $contactColumn = $this->contactColumn();
        if ($contactColumn) {
            $values[$contactColumn] = $payload['contact_number'] ?? null;
        }

        if (Schema::hasColumn('beneficiaries', 'address')) {
            $values['address'] = $payload['address'] ?? null;
        }

        if ($this->hasStructuredName($payload)) {
            foreach (['first_name', 'middle_name', 'last_name'] as $column) {
                $values[$column] = $payload[$column] ?? null;
            }
        }

        if ($creating && Schema::hasColumn('beneficiaries', 'created_at')) {
            $values['created_at'] = now();
        }

        return $values;
    }

    private function findBeneficiary(int $id): ?object
    {
        $select = [
            'id',
            DB::raw($this->codeColumn().' as code'),
            DB::raw($this->nameColumn().' as name'),
            DB::raw($this->activeColumn().' as active'),
        ];

        if (Schema::hasColumn('beneficiaries', 'created_at')) {
            $select[] = 'created_at';
        } else {
            $select[] = DB::raw('null as created_at');
        }

        if (Schema::hasColumn('beneficiaries', 'updated_at')) {
            $select[] = 'updated_at';
        } else {
            $select[] = DB::raw('null as updated_at');
        }

        $contactColumn = $this->contactColumn();
        if ($contactColumn) {
            $select[] = DB::raw($contactColumn.' as contact_number');
        }
        if (Schema::hasColumn('beneficiaries', 'address')) {
            $select[] = 'address';
        }

        foreach (['first_name', 'middle_name', 'last_name'] as $column) {
            $select[] = Schema::hasColumn('beneficiaries', $column)
                ? $column
                : DB::raw("null as $column");
        }

        return DB::table('beneficiaries')->select($select)->where('id', $id)->first();
    }

    private function withStructuredName(array $payload, ?object $existing = null): array
    {
        if (! $this->hasStructuredName($payload)) {
            if ($existing && $this->hasSavedStructuredName($existing) && trim($payload['name']) !== trim((string) $existing->name)) {
                throw ValidationException::withMessages([
                    'name' => 'Submit the structured name fields to change a structured beneficiary name.',
                ]);
            }

            return $payload;
        }

        if (! $this->hasStructuredNameColumns()) {
            throw ValidationException::withMessages([
                'first_name' => 'Structured name fields are unavailable until the database migration is applied.',
            ]);
        }

        $firstName = $this->normalizeNamePart($payload['first_name'] ?? null);
        $middleName = $this->normalizeMiddleInitial($payload['middle_name'] ?? null, $existing);
        $lastName = $this->normalizeNamePart($payload['last_name'] ?? null);

        if ($firstName === '') {
            throw ValidationException::withMessages(['first_name' => 'First Name is required.']);
        }
        if ($lastName === '') {
            throw ValidationException::withMessages(['last_name' => 'Last Name is required.']);
        }

        if ($existing && ! $this->hasSavedStructuredName($existing) && ! ($payload['name_review_confirmed'] ?? false)) {
            throw ValidationException::withMessages([
                'name_review_confirmed' => 'Confirm that you manually reviewed the legacy name before separating it.',
            ]);
        }

        $hasUnchangedStructuredName = $existing
            && $firstName === $this->normalizeNamePart($existing->first_name ?? null)
            && $middleName === ($existing->middle_name ?? null)
            && $lastName === $this->normalizeNamePart($existing->last_name ?? null);

        if ($hasUnchangedStructuredName) {
            $payload['name'] = (string) $existing->name;
            $payload['first_name'] = $existing->first_name;
            $payload['middle_name'] = $existing->middle_name;
            $payload['last_name'] = $existing->last_name;

            return $payload;
        }

        $canonicalName = implode(' ', array_filter([$firstName, $middleName ?? '', $lastName], static fn (string $part): bool => $part !== ''));
        if (Str::length($canonicalName) > 120) {
            throw ValidationException::withMessages([
                'last_name' => 'The combined name must not exceed 120 characters.',
            ]);
        }

        $payload['name'] = $canonicalName;
        $payload['first_name'] = $firstName;
        $payload['middle_name'] = $middleName;
        $payload['last_name'] = $lastName;

        return $payload;
    }

    private function hasStructuredName(array $payload): bool
    {
        return filled($payload['first_name'] ?? null)
            || filled($payload['middle_name'] ?? null)
            || filled($payload['last_name'] ?? null);
    }

    private function hasSavedStructuredName(object $record): bool
    {
        return filled($record->first_name ?? null) || filled($record->last_name ?? null);
    }

    private function hasStructuredNameColumns(): bool
    {
        return Schema::hasColumn('beneficiaries', 'first_name')
            && Schema::hasColumn('beneficiaries', 'middle_name')
            && Schema::hasColumn('beneficiaries', 'last_name');
    }

    private function normalizeNamePart(?string $value): string
    {
        return preg_replace('/\s+/u', ' ', trim((string) $value)) ?? trim((string) $value);
    }

    private function normalizeMiddleInitial(?string $value, ?object $existing): ?string
    {
        if ($value === null || trim($value) === '') {
            return null;
        }

        $middleInitial = trim($value);
        if (preg_match('/^\p{L}\p{M}*\.?$/u', $middleInitial) === 1) {
            return Str::upper(rtrim($middleInitial, '.')).'.';
        }

        if ($existing && $value === (string) ($existing->middle_name ?? '')) {
            return (string) $existing->middle_name;
        }

        throw ValidationException::withMessages([
            'middle_name' => 'Middle Initial must be a single alphabetic letter, optionally followed by a period.',
        ]);
    }

    private function isUniqueConstraintViolation(QueryException $exception): bool
    {
        $sqlState = $exception->errorInfo[0] ?? null;
        $driverCode = $exception->errorInfo[1] ?? null;
        $message = Str::lower($exception->getMessage());

        return $sqlState === '23505'
            || $driverCode === 1062
            || ($sqlState === '23000' && str_contains($message, 'unique constraint'));
    }

    private function nameColumn(): string
    {
        return Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
    }

    private function codeColumn(): string
    {
        return Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
    }

    private function activeColumn(): string
    {
        return Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';
    }

    private function contactColumn(): ?string
    {
        foreach (['contact_number', 'contact_no', 'contact', 'phone', 'mobile_number'] as $column) {
            if (Schema::hasColumn('beneficiaries', $column)) {
                return $column;
            }
        }

        return null;
    }

    private function withUpdatedTimestamp(array $values): array
    {
        if (Schema::hasColumn('beneficiaries', 'updated_at')) {
            $values['updated_at'] = now();
        }

        return $values;
    }

    private function hasBeneficiaryChanges(object $existing, array $values): bool
    {
        $currentValues = [
            $this->nameColumn() => $existing->name,
            $this->codeColumn() => $existing->code,
            $this->activeColumn() => $existing->active,
        ];

        $contactColumn = $this->contactColumn();
        if ($contactColumn !== null) {
            $currentValues[$contactColumn] = $existing->contact_number ?? null;
        }

        if (Schema::hasColumn('beneficiaries', 'address')) {
            $currentValues['address'] = $existing->address ?? null;
        }

        foreach (['first_name', 'middle_name', 'last_name'] as $column) {
            if (Schema::hasColumn('beneficiaries', $column)) {
                $currentValues[$column] = $existing->{$column} ?? null;
            }
        }

        foreach ($values as $column => $value) {
            if ($column === 'updated_at') {
                continue;
            }

            if ($column === $this->activeColumn()) {
                if ((bool) $currentValues[$column] !== (bool) $value) {
                    return true;
                }

                continue;
            }

            if (($currentValues[$column] ?? null) !== $value) {
                return true;
            }
        }

        return false;
    }

    private function recordAudit(array $payload, string $action, string $description): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $values = ['module' => 'Beneficiaries', 'action' => $action];

        if (Schema::hasColumn('audit_logs', 'user_id')) {
            $values['user_id'] = $payload['admin_id'] ?? null;
        }
        if (Schema::hasColumn('audit_logs', 'user_name')) {
            $values['user_name'] = $payload['admin_name'] ?? null;
        }
        if (Schema::hasColumn('audit_logs', 'description')) {
            $values['description'] = $payload['remarks'] ?? $description;
        }
        if (Schema::hasColumn('audit_logs', 'details')) {
            $values['details'] = $payload['remarks'] ?? $description;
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

        try {
            DB::table('audit_logs')->insert($values);
        } catch (\Throwable $error) {
            // A failed audit write must not turn a saved beneficiary into a
            // failed API response; callers may otherwise retry and duplicate it.
            report($error);
        }
    }
}
