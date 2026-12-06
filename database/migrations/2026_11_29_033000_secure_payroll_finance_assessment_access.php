<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        if (DB::connection()->getDriverName() !== 'pgsql') {
            return;
        }

        $tableNames = [
            'payroll_finance_assessment_batches',
            'payroll_finance_assessments',
        ];
        foreach ($tableNames as $tableName) {
            if (! Schema::hasTable($tableName)) {
                throw new RuntimeException("Required Finance assessment table [{$tableName}] does not exist.");
            }
        }

        $policyCount = DB::table('pg_policies')
            ->where('schemaname', 'public')
            ->whereIn('tablename', $tableNames)
            ->count();
        if ($policyCount !== 0) {
            throw new RuntimeException('Existing Finance assessment RLS policies require review before this security migration can proceed.');
        }

        $apiRolesCanBypassRls = DB::table('pg_roles')
            ->whereIn('rolname', ['anon', 'authenticated'])
            ->where(function ($query): void {
                $query->where('rolsuper', true)
                    ->orWhere('rolbypassrls', true);
            })
            ->exists();
        if ($apiRolesCanBypassRls) {
            throw new RuntimeException('The anon and authenticated roles must not bypass RLS on Finance assessment tables.');
        }

        $serverAccess = DB::selectOne(<<<'SQL'
            SELECT
                count(*) FILTER (WHERE db_role.rolsuper OR relation.relowner = db_role.oid)::integer AS owner_access_table_count,
                count(*) FILTER (WHERE
                    has_table_privilege(current_user, relation.oid, 'SELECT')
                    AND has_table_privilege(current_user, relation.oid, 'INSERT')
                    AND has_table_privilege(current_user, relation.oid, 'UPDATE')
                    AND has_table_privilege(current_user, relation.oid, 'DELETE')
                )::integer AS accessible_table_count
            FROM pg_class AS relation
            JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
            JOIN pg_roles AS db_role ON db_role.rolname = current_user
            WHERE namespace.nspname = 'public'
              AND relation.relname IN (?, ?)
              AND relation.relkind = 'r'
            SQL,
            $tableNames,
        );

        if ((int) ($serverAccess?->owner_access_table_count ?? 0) !== 2
            || (int) ($serverAccess?->accessible_table_count ?? 0) !== 2) {
            throw new RuntimeException('The Laravel database role must own both Finance assessment tables and retain their existing table privileges.');
        }

        $sequenceNames = [
            'payroll_finance_assessment_batches_id_seq',
            'payroll_finance_assessments_id_seq',
        ];
        $sequenceAccess = DB::selectOne(<<<'SQL'
            SELECT
                count(*)::integer AS sequence_count,
                count(*) FILTER (
                    WHERE has_sequence_privilege(current_user, seq.oid, 'USAGE')
                      AND (db_role.rolsuper OR seq.relowner = db_role.oid)
                )::integer AS usable_sequence_count
            FROM pg_class AS seq
            JOIN pg_namespace AS namespace ON namespace.oid = seq.relnamespace
            JOIN pg_roles AS db_role ON db_role.rolname = current_user
            WHERE namespace.nspname = 'public'
              AND seq.relname IN (?, ?)
              AND seq.relkind = 'S'
            SQL,
            $sequenceNames,
        );

        if ((int) ($sequenceAccess?->sequence_count ?? 0) !== 2
            || (int) ($sequenceAccess?->usable_sequence_count ?? 0) !== 2) {
            throw new RuntimeException('The expected Finance assessment ID sequences must exist and remain accessible to Laravel.');
        }

        $roles = DB::table('pg_roles')
            ->whereIn('rolname', ['anon', 'authenticated'])
            ->orderBy('rolname')
            ->pluck('rolname')
            ->all();
        $grantees = implode(', ', array_merge(['PUBLIC'], $roles));

        foreach ($tableNames as $tableName) {
            DB::statement("ALTER TABLE public.{$tableName} ENABLE ROW LEVEL SECURITY");
        }

        DB::statement("REVOKE ALL PRIVILEGES ON TABLE public.payroll_finance_assessment_batches, public.payroll_finance_assessments FROM {$grantees}");
        DB::statement("REVOKE ALL PRIVILEGES ON SEQUENCE public.payroll_finance_assessment_batches_id_seq, public.payroll_finance_assessments_id_seq FROM {$grantees}");

        if ($roles !== []) {
            $roleRows = implode(', ', array_fill(0, count($roles), '(?::text)'));
            $tablePlaceholders = implode(', ', array_fill(0, count($tableNames), '?'));
            $remainingTableAccess = DB::selectOne(<<<SQL
                SELECT count(*)::integer AS exposed_count
                FROM pg_class AS relation
                JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
                CROSS JOIN (VALUES {$roleRows}) AS api_role(role_name)
                WHERE namespace.nspname = 'public'
                  AND relation.relname IN ({$tablePlaceholders})
                  AND relation.relkind = 'r'
                  AND (
                    has_table_privilege(api_role.role_name, relation.oid, 'SELECT')
                    OR has_table_privilege(api_role.role_name, relation.oid, 'INSERT')
                    OR has_table_privilege(api_role.role_name, relation.oid, 'UPDATE')
                    OR has_table_privilege(api_role.role_name, relation.oid, 'DELETE')
                    OR has_table_privilege(api_role.role_name, relation.oid, 'TRUNCATE')
                    OR has_table_privilege(api_role.role_name, relation.oid, 'REFERENCES')
                    OR has_table_privilege(api_role.role_name, relation.oid, 'TRIGGER')
                  )
                SQL,
                [...$roles, ...$tableNames],
            );

            $sequencePlaceholders = implode(', ', array_fill(0, count($sequenceNames), '?'));
            $remainingSequenceAccess = DB::selectOne(<<<SQL
                SELECT count(*)::integer AS exposed_count
                FROM pg_class AS sequence
                JOIN pg_namespace AS namespace ON namespace.oid = sequence.relnamespace
                CROSS JOIN (VALUES {$roleRows}) AS api_role(role_name)
                WHERE namespace.nspname = 'public'
                  AND sequence.relname IN ({$sequencePlaceholders})
                  AND sequence.relkind = 'S'
                  AND (
                    has_sequence_privilege(api_role.role_name, sequence.oid, 'USAGE')
                    OR has_sequence_privilege(api_role.role_name, sequence.oid, 'SELECT')
                    OR has_sequence_privilege(api_role.role_name, sequence.oid, 'UPDATE')
                  )
                SQL,
                [...$roles, ...$sequenceNames],
            );

            if ((int) ($remainingTableAccess?->exposed_count ?? 0) !== 0
                || (int) ($remainingSequenceAccess?->exposed_count ?? 0) !== 0) {
                throw new RuntimeException('Finance assessment privileges remain available to an API role after revocation.');
            }
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (DB::connection()->getDriverName() !== 'pgsql') {
            return;
        }

        throw new LogicException(
            'This security migration is intentionally irreversible; restoring public assessment table or sequence access is unsafe.'
        );
    }
};
