<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class UserAccountController extends Controller
{
    private const ROLES = [
        'production_clerk',
        'inventory_bookkeeper',
        'payroll_personnel',
        'finance_officer',
        'manager_admin',
        'harvester',
    ];

    public function store(Request $request): JsonResponse
    {
        $usernameRules = ['required', 'string', 'max:255'];
        if ($request->input('role') === 'harvester') {
            $usernameRules[] = Rule::unique('users', 'username');
        }

        $payload = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'first_name' => ['nullable', 'string', 'max:120'],
            'middle_name' => ['nullable', 'string', 'max:120'],
            'last_name' => ['nullable', 'string', 'max:120'],
            'name_review_confirmed' => ['sometimes', 'boolean'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')],
            'username' => $usernameRules,
            'password' => ['required', 'string', 'min:6'],
            'role' => ['required', 'string', Rule::in(self::ROLES)],
            'active' => ['required', 'boolean'],
            'contact' => ['nullable', 'string', 'max:255'],
            'remarks' => ['nullable', 'string'],
            'admin_id' => ['nullable', 'integer'],
            'admin_name' => ['nullable', 'string', 'max:255'],
        ]);

        $payload = $this->withStructuredHarvesterName($payload, null, $payload['role'] === 'harvester');

        $id = DB::table('users')->insertGetId($this->userValues($payload, creating: true));

        $account = $this->findUser($id);
        $payload['admin_id'] ??= $id;
        $this->recordAudit($payload, 'Created', "Created user account {$account->name}");

        return response()->json($account, 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $existing = $this->findUser($id);
        abort_if(! $existing, 404, 'User not found.');

        $payload = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'first_name' => ['nullable', 'string', 'max:120'],
            'middle_name' => ['nullable', 'string', 'max:120'],
            'last_name' => ['nullable', 'string', 'max:120'],
            'name_review_confirmed' => ['sometimes', 'boolean'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')->ignore($id)],
            'username' => ['required', 'string', 'max:255'],
            'role' => ['required', 'string', Rule::in(self::ROLES)],
            'active' => ['required', 'boolean'],
            'contact' => ['nullable', 'string', 'max:255'],
            'remarks' => ['nullable', 'string'],
            'admin_id' => ['nullable', 'integer'],
            'admin_name' => ['nullable', 'string', 'max:255'],
        ]);

        $payload = $this->withStructuredHarvesterName(
            $payload,
            $existing,
            $payload['role'] === 'harvester',
        );

        DB::table('users')->where('id', $id)->update($this->userValues($payload, creating: false));

        $account = $this->findUser($id);
        $payload['admin_id'] ??= $id;
        $this->recordAudit($payload, 'Updated', "Updated user account {$account->name}");

        return response()->json($account);
    }

    public function updateHarvester(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'first_name' => ['nullable', 'string', 'max:120'],
            'middle_name' => ['nullable', 'string', 'max:120'],
            'last_name' => ['nullable', 'string', 'max:120'],
            'name_review_confirmed' => ['sometimes', 'boolean'],
            'username' => ['sometimes', 'required', 'string', 'max:255', Rule::unique('users', 'username')->ignore($id)],
            'contact' => ['nullable', 'string', 'max:255'],
            'address' => ['nullable', 'string', 'max:2000'],
            'active' => ['required', 'boolean'],
        ]);

        $actor = $this->findUser((int) $request->user()->getAuthIdentifier());
        abort_unless($actor, 403, 'The authenticated user could not be verified.');

        return DB::transaction(function () use ($id, $payload, $actor): JsonResponse {
            $harvester = $this->findUser($id);
            abort_unless($harvester && $harvester->role === 'harvester', 404, 'Harvester not found.');

            $payload = $this->withStructuredHarvesterName($payload, $harvester, true);

            $values = [
                $this->nameColumn() => trim($payload['name']),
                $this->activeColumn() => $payload['active'],
                'updated_at' => now(),
            ];

            if (array_key_exists('username', $payload)) {
                $values['username'] = trim($payload['username']);
            }

            if (Schema::hasColumn('users', 'contact_information')) {
                $values['contact_information'] = isset($payload['contact']) ? trim($payload['contact']) : null;
            }

            if (Schema::hasColumn('users', 'remarks')) {
                $values['remarks'] = isset($payload['address']) ? trim($payload['address']) : null;
            }

            if ($this->hasStructuredName($payload)) {
                foreach (['first_name', 'middle_name', 'last_name'] as $column) {
                    $values[$column] = $payload[$column] ?? null;
                }
            }

            $query = DB::table('users')->where('id', $id);
            if (Schema::hasColumn('users', 'role')) {
                $query->where('role', 'harvester');
            } elseif (Schema::hasColumn('users', 'role_id') && Schema::hasTable('roles')) {
                $query->whereIn('role_id', DB::table('roles')->select('id')->where('code', 'harvester'));
            }

            abort_unless($query->update($values) === 1, 404, 'Harvester not found.');

            $updatedHarvester = $this->findUser($id);
            $auditPayload = [
                'admin_id' => (int) $actor->id,
                'admin_name' => (string) $actor->name,
                'remarks' => 'Harvester master information updated.',
            ];
            $this->recordAudit($auditPayload, 'Updated', "Updated harvester account {$updatedHarvester->name}");

            return response()->json($updatedHarvester);
        });
    }

    public function status(Request $request, int $id): JsonResponse
    {
        $payload = $request->validate([
            'active' => ['required', 'boolean'],
            'admin_id' => ['nullable', 'integer'],
            'admin_name' => ['nullable', 'string', 'max:255'],
            'remarks' => ['nullable', 'string'],
        ]);

        $column = $this->activeColumn();
        DB::table('users')->where('id', $id)->update([
            $column => $payload['active'],
            'updated_at' => now(),
        ]);

        $account = $this->findUser($id);
        $action = $payload['active'] ? 'Activated' : 'Deactivated';
        $payload['admin_id'] ??= $id;
        $this->recordAudit($payload, $action, "{$action} user account {$account->name}");

        return response()->json($account);
    }

    private function userValues(array $payload, bool $creating): array
    {
        $values = [
            $this->nameColumn() => $payload['name'],
            'email' => strtolower(trim($payload['email'])),
            $this->activeColumn() => $payload['active'],
            'updated_at' => now(),
        ];

        if (Schema::hasColumn('users', 'username')) {
            $values['username'] = $payload['username'];
        }

        if (Schema::hasColumn('users', 'role_id')) {
            $values['role_id'] = $this->roleId($payload['role']);
        } elseif (Schema::hasColumn('users', 'role')) {
            $values['role'] = $payload['role'];
        }

        if (Schema::hasColumn('users', 'contact_information')) {
            $values['contact_information'] = $payload['contact'] ?? null;
        }

        if (Schema::hasColumn('users', 'remarks')) {
            $values['remarks'] = $payload['remarks'] ?? null;
        }

        if ($this->hasStructuredName($payload)) {
            foreach (['first_name', 'middle_name', 'last_name'] as $column) {
                $values[$column] = $payload[$column] ?? null;
            }
        }

        if ($creating) {
            $values[$this->passwordColumn()] = Hash::make($payload['password']);
            $values['created_at'] = now();
        }

        return $values;
    }

    private function findUser(int $id): ?object
    {
        $query = DB::table('users')->where('users.id', $id);

        if (Schema::hasColumn('users', 'role_id') && Schema::hasTable('roles')) {
            $query->leftJoin('roles', 'roles.id', '=', 'users.role_id');
            $roleSelect = DB::raw('roles.code as role');
        } else {
            $roleSelect = Schema::hasColumn('users', 'role') ? DB::raw('users.role as role') : DB::raw("'production_clerk' as role");
        }

        $select = [
            'users.id',
            DB::raw('users.'.$this->nameColumn().' as name'),
            'users.email',
            $roleSelect,
            DB::raw('users.'.$this->activeColumn().' as active'),
            'users.last_login_at',
            'users.updated_at',
        ];

        if (Schema::hasColumn('users', 'username')) {
            $select[] = 'users.username';
        }

        if (Schema::hasColumn('users', 'contact_information')) {
            $select[] = 'users.contact_information';
        }

        if (Schema::hasColumn('users', 'remarks')) {
            $select[] = 'users.remarks';
        }

        foreach (['first_name', 'middle_name', 'last_name'] as $column) {
            $select[] = Schema::hasColumn('users', $column)
                ? "users.$column"
                : DB::raw("null as $column");
        }

        return $query->select($select)->first();
    }

    private function withStructuredHarvesterName(array $payload, ?object $existing, bool $harvesterRole): array
    {
        $hasStructuredName = $this->hasStructuredName($payload);

        if ($hasStructuredName && ! $harvesterRole) {
            throw ValidationException::withMessages([
                'first_name' => 'Structured name fields are only supported for harvester accounts.',
            ]);
        }

        if (! $this->hasStructuredName($payload)) {
            if ($existing && $this->hasSavedStructuredName($existing) && trim($payload['name']) !== trim((string) $existing->name)) {
                throw ValidationException::withMessages([
                    'name' => 'Submit the structured name fields to change a structured harvester name.',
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
        return Schema::hasColumn('users', 'first_name')
            && Schema::hasColumn('users', 'middle_name')
            && Schema::hasColumn('users', 'last_name');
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

    private function roleId(string $role): ?int
    {
        if (! Schema::hasTable('roles')) {
            return null;
        }

        $existing = DB::table('roles')->where('code', $role)->value('id');
        if ($existing) {
            return (int) $existing;
        }

        $values = [];
        if (Schema::hasColumn('roles', 'code')) {
            $values['code'] = $role;
        }
        if (Schema::hasColumn('roles', 'label')) {
            $values['label'] = ucwords(str_replace('_', ' ', $role));
        } elseif (Schema::hasColumn('roles', 'name')) {
            $values['name'] = ucwords(str_replace('_', ' ', $role));
        }
        if (Schema::hasColumn('roles', 'created_at')) {
            $values['created_at'] = now();
        }
        if (Schema::hasColumn('roles', 'updated_at')) {
            $values['updated_at'] = now();
        }

        return empty($values) ? null : (int) DB::table('roles')->insertGetId($values);
    }

    private function nameColumn(): string
    {
        return Schema::hasColumn('users', 'full_name') ? 'full_name' : 'name';
    }

    private function passwordColumn(): string
    {
        return Schema::hasColumn('users', 'password_hash') ? 'password_hash' : 'password';
    }

    private function activeColumn(): string
    {
        return Schema::hasColumn('users', 'is_active') ? 'is_active' : 'active';
    }

    private function recordAudit(array $payload, string $action, string $description): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $values = [
            'module' => 'Users',
            'action' => $action,
        ];

        if (Schema::hasColumn('audit_logs', 'user_id')) {
            $values['user_id'] = $payload['admin_id'];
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

        DB::table('audit_logs')->insert($values);
    }
}
