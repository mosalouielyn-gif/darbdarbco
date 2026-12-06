<?php

namespace App\Console\Commands;

use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Database\Connection;
use Illuminate\Database\Schema\Builder as SchemaBuilder;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

#[Signature('harvesters:copy-legacy-users {--apply : Persist the preflighted copy} {--database= : Database connection to use; required with --apply}')]
#[Description('Preview or copy existing Harvester-role users into the Harvester master table.')]
class CopyLegacyHarvesterUsersToMaster extends Command
{
    private const CONFLICT_LABELS = [
        'missing_codes' => 'Source records with missing codes',
        'missing_full_names' => 'Source records with missing full names',
        'invalid_statuses' => 'Source records with unsupported status values',
        'duplicate_source_ids' => 'Duplicate source user IDs',
        'duplicate_source_codes' => 'Duplicate source codes',
        'unexpected_target_rows' => 'Unexpected existing target rows',
        'duplicate_target_codes' => 'Duplicate target codes',
        'duplicate_target_source_ids' => 'Duplicate target source mappings',
        'mismatched_existing_mappings' => 'Existing mapped rows that differ from their source',
        'source_code_collisions' => 'Unmapped source codes already used in the target',
    ];

    /**
     * Execute the console command.
     */
    public function handle(): int
    {
        $databaseName = $this->option('database');

        if ($this->option('apply') && (! is_string($databaseName) || $databaseName === '')) {
            $this->error('Applying the copy requires an explicit --database connection.');

            return self::FAILURE;
        }

        $databaseName = is_string($databaseName) && $databaseName !== ''
            ? $databaseName
            : (string) config('database.default');

        try {
            $connection = DB::connection($databaseName);

            if ($this->option('apply')) {
                $plan = $connection->transaction(function () use ($connection): array {
                    $plan = $this->buildPlan($connection, lockSourceRows: true);

                    if (array_sum($plan['conflicts']) === 0) {
                        foreach ($plan['pending_rows'] as $attributes) {
                            $connection->table('harvesters')->insert($attributes);
                        }

                        $plan['copied_count'] = count($plan['pending_rows']);
                    }

                    return $plan;
                });
            } else {
                $plan = $this->buildPlan($connection, lockSourceRows: false);
            }
        } catch (Throwable) {
            $this->error('The copy failed. If applying, its transaction was rolled back and no partial copy was committed.');

            return self::FAILURE;
        }

        $this->line('Harvester-role source records: '.$plan['source_count']);
        $this->line('Exact existing mappings: '.$plan['already_copied_count']);
        $this->line('New records prepared: '.count($plan['pending_rows']));

        $conflictCount = array_sum($plan['conflicts']);
        if ($conflictCount > 0) {
            $this->error('Preflight found conflicts; no records were copied.');

            foreach (self::CONFLICT_LABELS as $key => $label) {
                if ($plan['conflicts'][$key] > 0) {
                    $this->line("- {$label}: {$plan['conflicts'][$key]}");
                }
            }

            return self::FAILURE;
        }

        if ($this->option('apply')) {
            $this->info('Committed new Harvester master records: '.$plan['copied_count']);
        } else {
            $this->info('Dry run complete; no database records were changed. Use --apply --database=... only after separate approval.');
        }

        return self::SUCCESS;
    }

    /**
     * @return array{
     *     source_count: int,
     *     already_copied_count: int,
     *     pending_rows: list<array<string, mixed>>,
     *     conflicts: array<string, int>,
     *     copied_count?: int
     * }
     */
    private function buildPlan(Connection $connection, bool $lockSourceRows): array
    {
        $schema = $connection->getSchemaBuilder();

        foreach (['users', 'harvesters'] as $table) {
            if (! $schema->hasTable($table)) {
                throw new RuntimeException('The source or target table is unavailable.');
            }
        }

        foreach ([
            'code',
            'full_name',
            'first_name',
            'middle_name',
            'last_name',
            'contact_number',
            'address',
            'is_active',
            'source_user_id',
            'created_at',
            'updated_at',
        ] as $column) {
            if (! $schema->hasColumn('harvesters', $column)) {
                throw new RuntimeException('The Harvester master table does not match the reviewed schema.');
            }
        }

        if (! $schema->hasColumn('users', 'username')) {
            throw new RuntimeException('The legacy Harvester code column is unavailable.');
        }

        $nameColumn = $this->firstExistingColumn($schema, 'users', ['full_name', 'name']);
        $statusColumn = $this->firstExistingColumn($schema, 'users', ['is_active', 'active']);

        if ($nameColumn === null || $statusColumn === null) {
            throw new RuntimeException('The legacy Harvester name or status column is unavailable.');
        }

        $userQuery = $connection->table('users');
        if ($schema->hasColumn('users', 'role_id') && $schema->hasTable('roles') && $schema->hasColumn('roles', 'code')) {
            $roleIds = $connection->table('roles')->where('code', 'harvester')->pluck('id');
            if ($roleIds->isEmpty()) {
                throw new RuntimeException('The Harvester role is missing from the roles table.');
            }

            $userQuery->whereIn('role_id', $roleIds);
        } elseif ($schema->hasColumn('users', 'role')) {
            $userQuery->where('role', 'harvester');
        } else {
            throw new RuntimeException('The legacy Harvester role mapping is unavailable.');
        }

        $selection = [
            'id',
            'username as code',
            $nameColumn.' as full_name',
            $statusColumn.' as is_active',
        ];
        foreach ([
            'first_name' => 'first_name',
            'middle_name' => 'middle_name',
            'last_name' => 'last_name',
            'contact_number' => $this->firstExistingColumn($schema, 'users', ['contact_information', 'contact']),
            'address' => $this->firstExistingColumn($schema, 'users', ['remarks', 'address']),
            'created_at' => $this->firstExistingColumn($schema, 'users', ['created_at']),
            'updated_at' => $this->firstExistingColumn($schema, 'users', ['updated_at']),
        ] as $alias => $sourceColumn) {
            $selection[] = $sourceColumn === null
                ? $connection->raw("NULL as {$alias}")
                : "{$sourceColumn} as {$alias}";
        }

        $userQuery->select($selection)->orderBy('id');
        if ($lockSourceRows) {
            $userQuery->lockForUpdate();
        }

        $sourceRows = $userQuery->get()->all();
        $targetRows = $connection->table('harvesters')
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
                'source_user_id',
                'created_at',
                'updated_at',
            ])
            ->orderBy('id')
            ->get()
            ->all();

        $conflicts = array_fill_keys(array_keys(self::CONFLICT_LABELS), 0);
        $sourceById = [];
        $seenSourceIds = [];
        $sourceCodeCounts = [];

        foreach ($sourceRows as $source) {
            $sourceId = (string) $source->id;
            if (isset($seenSourceIds[$sourceId])) {
                $conflicts['duplicate_source_ids']++;

                continue;
            }
            $seenSourceIds[$sourceId] = true;

            $code = $source->code === null ? null : (string) $source->code;
            $fullName = $source->full_name === null ? null : (string) $source->full_name;
            $sourceIsActive = $this->booleanStatus($source->is_active);
            $isValid = true;

            if ($code === null || trim($code) === '') {
                $conflicts['missing_codes']++;
                $isValid = false;
            }

            if ($fullName === null || trim($fullName) === '') {
                $conflicts['missing_full_names']++;
                $isValid = false;
            }

            if ($sourceIsActive === null) {
                $conflicts['invalid_statuses']++;
                $isValid = false;
            }

            if (! $isValid) {
                continue;
            }

            $attributes = [
                'code' => $code,
                'full_name' => $fullName,
                'first_name' => $this->nullableString($source->first_name),
                'middle_name' => $this->nullableString($source->middle_name),
                'last_name' => $this->nullableString($source->last_name),
                'contact_number' => $this->nullableString($source->contact_number),
                'address' => $this->nullableString($source->address),
                'is_active' => $sourceIsActive,
                'source_user_id' => (int) $source->id,
                'created_at' => $source->created_at,
                'updated_at' => $source->updated_at,
            ];

            $sourceById[$sourceId] = $attributes;
            $sourceCodeCounts[$code] = ($sourceCodeCounts[$code] ?? 0) + 1;
        }

        foreach ($sourceCodeCounts as $count) {
            if ($count > 1) {
                $conflicts['duplicate_source_codes']++;
            }
        }

        $targetBySourceId = [];
        $targetCodeCounts = [];
        $exactMappings = [];

        foreach ($targetRows as $target) {
            $targetCode = (string) $target->code;
            $targetCodeCounts[$targetCode] = ($targetCodeCounts[$targetCode] ?? 0) + 1;

            if ($target->source_user_id === null) {
                $conflicts['unexpected_target_rows']++;

                continue;
            }

            $sourceId = (string) $target->source_user_id;
            if (! array_key_exists($sourceId, $sourceById)) {
                $conflicts['unexpected_target_rows']++;

                continue;
            }

            if (array_key_exists($sourceId, $targetBySourceId)) {
                $conflicts['duplicate_target_source_ids']++;

                continue;
            }

            $targetBySourceId[$sourceId] = $target;
            if ($this->matchesSource($target, $sourceById[$sourceId])) {
                $exactMappings[$sourceId] = true;
            } else {
                $conflicts['mismatched_existing_mappings']++;
            }
        }

        foreach ($targetCodeCounts as $count) {
            if ($count > 1) {
                $conflicts['duplicate_target_codes']++;
            }
        }

        $pendingRows = [];
        foreach ($sourceById as $sourceId => $attributes) {
            if (isset($targetBySourceId[$sourceId])) {
                continue;
            }

            if (($targetCodeCounts[$attributes['code']] ?? 0) > 0) {
                $conflicts['source_code_collisions']++;

                continue;
            }

            $pendingRows[] = $attributes;
        }

        return [
            'source_count' => count($sourceRows),
            'already_copied_count' => count($exactMappings),
            'pending_rows' => $pendingRows,
            'conflicts' => $conflicts,
        ];
    }

    /**
     * @param  list<string>  $candidates
     */
    private function firstExistingColumn(SchemaBuilder $schema, string $table, array $candidates): ?string
    {
        foreach ($candidates as $column) {
            if ($schema->hasColumn($table, $column)) {
                return $column;
            }
        }

        return null;
    }

    private function booleanStatus(mixed $value): ?bool
    {
        if ($value === true || $value === 1 || $value === '1') {
            return true;
        }

        if ($value === false || $value === 0 || $value === '0') {
            return false;
        }

        return null;
    }

    private function nullableString(mixed $value): ?string
    {
        return $value === null ? null : (string) $value;
    }

    /**
     * @param  array<string, mixed>  $expected
     */
    private function matchesSource(object $target, array $expected): bool
    {
        foreach ($expected as $column => $expectedValue) {
            $actualValue = $column === 'source_user_id'
                ? $target->source_user_id
                : $target->{$column};

            if ($column === 'is_active') {
                if ((bool) $actualValue !== $expectedValue) {
                    return false;
                }

                continue;
            }

            if ($column === 'source_user_id') {
                if ((string) $actualValue !== (string) $expectedValue) {
                    return false;
                }

                continue;
            }

            if ($actualValue === null || $expectedValue === null) {
                if ($actualValue !== $expectedValue) {
                    return false;
                }

                continue;
            }

            if ((string) $actualValue !== (string) $expectedValue) {
                return false;
            }
        }

        return true;
    }
}
