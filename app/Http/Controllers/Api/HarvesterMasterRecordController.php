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

class HarvesterMasterRecordController extends Controller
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
            'entries.*.address' => ['nullable', 'string', 'max:2000'],
            'entries.*.active' => ['required', 'boolean'],
        ]);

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

        $table = $this->harvesterTable();
        $existingCodes = DB::table($table)
            ->whereIn('code', array_column($preparedEntries, 'code'))
            ->pluck('code')
            ->all();
        foreach ($existingCodes as $existingCode) {
            foreach ($indicesByCode['code:'.(string) $existingCode] ?? [] as $index) {
                $errors["entries.{$index}.code"][] = 'This code is already assigned to another harvester.';
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }

        $actor = $request->user();
        abort_unless($actor, 403, 'The authenticated user could not be verified.');
        $timestamp = now();

        $createdIds = DB::transaction(function () use ($preparedEntries, $table, $timestamp): array {
            $createdIds = [];

            foreach ($preparedEntries as $entry) {
                try {
                    $createdIds[] = DB::table($table)->insertGetId([
                        'code' => $entry['code'],
                        'full_name' => $entry['full_name'],
                        'first_name' => $entry['first_name'],
                        'middle_name' => $entry['middle_name'],
                        'last_name' => $entry['last_name'],
                        'contact_number' => $entry['contact_number'],
                        'address' => $entry['address'],
                        'is_active' => $entry['active'],
                        'source_user_id' => null,
                        'created_at' => $timestamp,
                        'updated_at' => $timestamp,
                    ]);
                } catch (QueryException $exception) {
                    if (! $this->isUniqueConstraintViolation($exception)) {
                        throw $exception;
                    }

                    throw ValidationException::withMessages([
                        "entries.{$entry['index']}.code" => 'This code is already assigned to another harvester.',
                    ]);
                }
            }

            return $createdIds;
        });

        $createdRecords = DB::table($table)
            ->whereIn('id', $createdIds)
            ->orderBy('id')
            ->get([
                'id',
                'code',
                'full_name',
                'first_name',
                'middle_name',
                'last_name',
                'contact_number',
                'address',
                'is_active',
                'created_at',
                'updated_at',
            ]);

        foreach ($createdRecords as $harvester) {
            $this->recordAudit(
                (int) $actor->getAuthIdentifier(),
                (string) ($actor->name ?? ''),
                "Created Harvester master record {$harvester->code}.",
                'Created',
            );
        }

        return response()->json([
            'created_count' => $createdRecords->count(),
            'records' => $createdRecords,
        ], 201);
    }

    public function index(): JsonResponse
    {
        $records = DB::table($this->harvesterTable())
            ->select([
                'id',
                'code',
                'full_name',
                'first_name',
                'middle_name',
                'last_name',
                'contact_number',
                'address',
                'is_active',
                'created_at',
                'updated_at',
            ])
            ->orderBy('full_name')
            ->orderBy('id')
            ->get();

        return response()->json($records);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $submittedCode = $request->input('code');
        if (is_string($submittedCode)) {
            $request->merge(['code' => trim($submittedCode)]);
        }

        $payload = $request->validate([
            'code' => ['required', 'string', 'max:255', Rule::unique('harvesters', 'code')->ignore($id)],
            'name' => ['required', 'string', 'max:255'],
            'first_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'middle_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'last_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'name_review_confirmed' => ['sometimes', 'boolean'],
            'contact' => ['nullable', 'string', 'max:255'],
            'address' => ['nullable', 'string', 'max:2000'],
            'active' => ['required', 'boolean'],
        ]);

        $actor = $request->user();
        abort_unless($actor, 403, 'The authenticated user could not be verified.');

        $updatedHarvester = DB::transaction(function () use ($id, $payload): object {
            $table = $this->harvesterTable();
            $harvester = DB::table($table)->where('id', $id)->lockForUpdate()->first();
            abort_unless($harvester, 404, 'Harvester not found.');

            $values = [
                'code' => trim($payload['code']),
                'contact_number' => isset($payload['contact']) ? trim($payload['contact']) : null,
                'address' => isset($payload['address']) ? trim($payload['address']) : null,
                'is_active' => $payload['active'],
                'updated_at' => now(),
            ];

            if ($this->hasStructuredName($payload)) {
                [$fullName, $firstName, $middleName, $lastName] = $this->structuredName($payload, $harvester);
                $values += [
                    'full_name' => $fullName,
                    'first_name' => $firstName,
                    'middle_name' => $middleName,
                    'last_name' => $lastName,
                ];
            } elseif (trim($payload['name']) !== trim((string) $harvester->full_name)) {
                throw ValidationException::withMessages([
                    'name' => 'Submit manually reviewed name components to change the saved name.',
                ]);
            }

            DB::table($table)->where('id', $id)->update($values);

            return DB::table($table)
                ->select([
                    'id',
                    'code',
                    'full_name',
                    'first_name',
                    'middle_name',
                    'last_name',
                    'contact_number',
                    'address',
                    'is_active',
                    'created_at',
                    'updated_at',
                ])
                ->where('id', $id)
                ->first();
        });

        $this->recordAudit(
            (int) $actor->getAuthIdentifier(),
            (string) ($actor->name ?? ''),
            "Updated Harvester master record {$updatedHarvester->code}.",
        );

        return response()->json($updatedHarvester);
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array{string, string, ?string, string}
     */
    private function structuredName(array $payload, object $existing): array
    {
        $firstName = $this->normalizeNamePart($payload['first_name'] ?? null);
        $lastName = $this->normalizeNamePart($payload['last_name'] ?? null);

        if ($firstName === '') {
            throw ValidationException::withMessages(['first_name' => 'First Name is required.']);
        }

        if ($lastName === '') {
            throw ValidationException::withMessages(['last_name' => 'Last Name is required.']);
        }

        $middleName = $this->normalizeMiddleInitial($payload['middle_name'] ?? null, $existing->middle_name);
        $hasExistingStructuredName = filled($existing->first_name) || filled($existing->last_name);

        if (! $hasExistingStructuredName && ! ($payload['name_review_confirmed'] ?? false)) {
            throw ValidationException::withMessages([
                'name_review_confirmed' => 'Confirm the manually reviewed legacy name before saving these components.',
            ]);
        }

        $fullName = implode(' ', array_filter(
            [$firstName, $middleName ?? '', $lastName],
            static fn (string $part): bool => $part !== '',
        ));

        if (Str::length($fullName) > 120) {
            throw ValidationException::withMessages([
                'last_name' => 'The combined name must not exceed 120 characters.',
            ]);
        }

        return [$fullName, $firstName, $middleName, $lastName];
    }

    private function hasStructuredName(array $payload): bool
    {
        return filled($payload['first_name'] ?? null)
            || filled($payload['middle_name'] ?? null)
            || filled($payload['last_name'] ?? null);
    }

    private function normalizeNamePart(?string $value): string
    {
        return preg_replace('/\s+/u', ' ', trim((string) $value)) ?? trim((string) $value);
    }

    private function normalizeMiddleInitial(?string $value, ?string $existing): ?string
    {
        if ($value === null || trim($value) === '') {
            return null;
        }

        $middleInitial = trim($value);
        if (preg_match('/^\p{L}\p{M}*\.?$/u', $middleInitial) === 1) {
            return Str::upper(rtrim($middleInitial, '.')).'.';
        }

        if ($existing !== null && $value === $existing) {
            return $existing;
        }

        throw ValidationException::withMessages([
            'middle_name' => 'Middle Initial must be a single alphabetic letter, optionally followed by a period.',
        ]);
    }

    private function harvesterTable(): string
    {
        return DB::connection()->getDriverName() === 'pgsql' ? 'public.harvesters' : 'harvesters';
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

    private function recordAudit(int $userId, string $userName, string $description, string $action = 'Updated'): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $values = ['module' => 'Harvesters', 'action' => $action];
        foreach (['user_id' => $userId, 'user_name' => $userName] as $column => $value) {
            if (Schema::hasColumn('audit_logs', $column)) {
                $values[$column] = $value;
            }
        }
        foreach (['description', 'details'] as $column) {
            if (Schema::hasColumn('audit_logs', $column)) {
                $values[$column] = $description;
            }
        }
        if (Schema::hasColumn('audit_logs', 'status')) {
            $values['status'] = 'Completed';
        }
        foreach (['logged_at', 'created_at', 'updated_at'] as $column) {
            if (Schema::hasColumn('audit_logs', $column)) {
                $values[$column] = now();
            }
        }

        try {
            DB::table('audit_logs')->insert($values);
        } catch (\Throwable $error) {
            report($error);
        }
    }
}
