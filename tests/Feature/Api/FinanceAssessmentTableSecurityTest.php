<?php

namespace Tests\Feature\Api;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class FinanceAssessmentTableSecurityTest extends TestCase
{
    private const ASSESSMENT_TABLES = [
        'payroll_finance_assessment_batches',
        'payroll_finance_assessments',
    ];

    private const ASSESSMENT_SEQUENCES = [
        'payroll_finance_assessment_batches_id_seq',
        'payroll_finance_assessments_id_seq',
    ];

    public function test_security_migration_only_targets_the_reviewed_assessment_tables_and_sequences(): void
    {
        $migrationPath = database_path('migrations/2026_11_29_033000_secure_payroll_finance_assessment_access.php');
        $migrationContents = file_get_contents($migrationPath);

        $this->assertIsString($migrationContents);
        foreach (self::ASSESSMENT_TABLES as $tableName) {
            $this->assertStringContainsString($tableName, $migrationContents);
        }
        foreach (self::ASSESSMENT_SEQUENCES as $sequenceName) {
            $this->assertStringContainsString($sequenceName, $migrationContents);
        }

        $this->assertStringContainsString('REVOKE ALL PRIVILEGES ON TABLE', $migrationContents);
        $this->assertStringContainsString('REVOKE ALL PRIVILEGES ON SEQUENCE', $migrationContents);
        $this->assertStringContainsString('DB::statement("ALTER TABLE public.{$tableName} ENABLE ROW LEVEL SECURITY");', $migrationContents);
        $this->assertStringContainsString('has_table_privilege(api_role.role_name, relation.oid, \'TRIGGER\')', $migrationContents);
        $this->assertStringContainsString('has_sequence_privilege(api_role.role_name, sequence.oid, \'UPDATE\')', $migrationContents);
        $this->assertStringContainsString('Finance assessment privileges remain available to an API role', $migrationContents);
        $this->assertStringContainsString("['anon', 'authenticated']", $migrationContents);
        $this->assertStringContainsString("['PUBLIC']", $migrationContents);
        $this->assertStringNotContainsString('CREATE POLICY', $migrationContents);
        $this->assertStringNotContainsString('FORCE ROW LEVEL SECURITY', $migrationContents);
        $this->assertDoesNotMatchRegularExpression('/\b(?:INSERT\s+INTO\s+|UPDATE\s+public\.|DELETE\s+FROM\s+|TRUNCATE\s+(?:TABLE\s+)?public\.)/i', $migrationContents);
        $this->assertLessThan(
            '2026_11_29_033205_add_consolidated_result_to_payroll_finance_assessments.php',
            basename($migrationPath),
        );
    }

    public function test_postgresql_reports_assessment_tables_private_and_laravel_role_still_authorized(): void
    {
        if (DB::connection()->getDriverName() !== 'pgsql') {
            $this->markTestSkipped('This read-only access check requires the dedicated PostgreSQL test connection.');
        }

        $apiRoleSecurity = DB::table('pg_roles')
            ->select(['rolname', 'rolsuper', 'rolbypassrls'])
            ->whereIn('rolname', ['anon', 'authenticated'])
            ->orderBy('rolname')
            ->get();

        $this->assertCount(2, $apiRoleSecurity);
        foreach ($apiRoleSecurity as $role) {
            $this->assertFalse((bool) $role->rolsuper, "{$role->rolname} must not be a PostgreSQL superuser.");
            $this->assertFalse((bool) $role->rolbypassrls, "{$role->rolname} must not bypass RLS.");
        }

        $tableAccess = DB::select(<<<'SQL'
            SELECT
                relation.relname AS table_name,
                CASE WHEN relation.relrowsecurity THEN 1 ELSE 0 END AS rls_enabled,
                (SELECT count(*)::integer FROM pg_policies policy
                 WHERE policy.schemaname = 'public' AND policy.tablename = relation.relname) AS policy_count,
                CASE WHEN has_table_privilege('anon', relation.oid, 'SELECT') THEN 1 ELSE 0 END AS anon_select,
                CASE WHEN has_table_privilege('anon', relation.oid, 'INSERT') THEN 1 ELSE 0 END AS anon_insert,
                CASE WHEN has_table_privilege('anon', relation.oid, 'UPDATE') THEN 1 ELSE 0 END AS anon_update,
                CASE WHEN has_table_privilege('anon', relation.oid, 'DELETE') THEN 1 ELSE 0 END AS anon_delete,
                CASE WHEN has_table_privilege('anon', relation.oid, 'TRUNCATE') THEN 1 ELSE 0 END AS anon_truncate,
                CASE WHEN has_table_privilege('anon', relation.oid, 'REFERENCES') THEN 1 ELSE 0 END AS anon_references,
                CASE WHEN has_table_privilege('anon', relation.oid, 'TRIGGER') THEN 1 ELSE 0 END AS anon_trigger,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'SELECT') THEN 1 ELSE 0 END AS authenticated_select,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'INSERT') THEN 1 ELSE 0 END AS authenticated_insert,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'UPDATE') THEN 1 ELSE 0 END AS authenticated_update,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'DELETE') THEN 1 ELSE 0 END AS authenticated_delete,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'TRUNCATE') THEN 1 ELSE 0 END AS authenticated_truncate,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'REFERENCES') THEN 1 ELSE 0 END AS authenticated_references,
                CASE WHEN has_table_privilege('authenticated', relation.oid, 'TRIGGER') THEN 1 ELSE 0 END AS authenticated_trigger,
                CASE WHEN has_table_privilege(current_user, relation.oid, 'SELECT') THEN 1 ELSE 0 END AS laravel_select,
                CASE WHEN has_table_privilege(current_user, relation.oid, 'INSERT') THEN 1 ELSE 0 END AS laravel_insert,
                CASE WHEN has_table_privilege(current_user, relation.oid, 'UPDATE') THEN 1 ELSE 0 END AS laravel_update,
                CASE WHEN has_table_privilege(current_user, relation.oid, 'DELETE') THEN 1 ELSE 0 END AS laravel_delete,
                CASE WHEN db_role.rolsuper OR db_role.rolbypassrls OR relation.relowner = db_role.oid THEN 1 ELSE 0 END AS laravel_bypasses_rls
            FROM pg_class relation
            JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
            JOIN pg_roles db_role ON db_role.rolname = current_user
            WHERE namespace.nspname = 'public'
              AND relation.relname IN (?, ?)
              AND relation.relkind = 'r'
            ORDER BY relation.relname
            SQL,
            self::ASSESSMENT_TABLES,
        );

        $this->assertCount(2, $tableAccess);
        foreach ($tableAccess as $table) {
            $this->assertSame(1, (int) $table->rls_enabled, "RLS should be enabled for {$table->table_name}.");
            $this->assertSame(0, (int) $table->policy_count, "No permissive policies should exist for {$table->table_name}.");

            foreach ([
                'anon_select', 'anon_insert', 'anon_update', 'anon_delete', 'anon_truncate', 'anon_references', 'anon_trigger',
                'authenticated_select', 'authenticated_insert', 'authenticated_update', 'authenticated_delete',
                'authenticated_truncate', 'authenticated_references', 'authenticated_trigger',
            ] as $privilege) {
                $this->assertSame(0, (int) $table->{$privilege}, "{$privilege} should be denied for {$table->table_name}.");
            }

            foreach (['laravel_select', 'laravel_insert', 'laravel_update', 'laravel_delete', 'laravel_bypasses_rls'] as $privilege) {
                $this->assertSame(1, (int) $table->{$privilege}, "{$privilege} should remain available for {$table->table_name}.");
            }
        }

        $sequenceAccess = DB::select(<<<'SQL'
            SELECT
                seq.relname AS sequence_name,
                CASE WHEN has_sequence_privilege(current_user, seq.oid, 'USAGE') THEN 1 ELSE 0 END AS laravel_usage,
                CASE WHEN has_sequence_privilege(current_user, seq.oid, 'SELECT') THEN 1 ELSE 0 END AS laravel_select,
                CASE WHEN has_sequence_privilege(current_user, seq.oid, 'UPDATE') THEN 1 ELSE 0 END AS laravel_update,
                CASE WHEN has_sequence_privilege('anon', seq.oid, 'USAGE') THEN 1 ELSE 0 END AS anon_usage,
                CASE WHEN has_sequence_privilege('anon', seq.oid, 'SELECT') THEN 1 ELSE 0 END AS anon_select,
                CASE WHEN has_sequence_privilege('anon', seq.oid, 'UPDATE') THEN 1 ELSE 0 END AS anon_update,
                CASE WHEN has_sequence_privilege('authenticated', seq.oid, 'USAGE') THEN 1 ELSE 0 END AS authenticated_usage,
                CASE WHEN has_sequence_privilege('authenticated', seq.oid, 'SELECT') THEN 1 ELSE 0 END AS authenticated_select,
                CASE WHEN has_sequence_privilege('authenticated', seq.oid, 'UPDATE') THEN 1 ELSE 0 END AS authenticated_update
            FROM pg_class seq
            JOIN pg_namespace namespace ON namespace.oid = seq.relnamespace
            WHERE namespace.nspname = 'public'
              AND seq.relname IN (?, ?)
              AND seq.relkind = 'S'
            ORDER BY seq.relname
            SQL,
            self::ASSESSMENT_SEQUENCES,
        );

        $this->assertCount(2, $sequenceAccess);
        foreach ($sequenceAccess as $sequence) {
            foreach (['laravel_usage', 'laravel_select', 'laravel_update'] as $privilege) {
                $this->assertSame(1, (int) $sequence->{$privilege});
            }
            foreach ([
                'anon_usage', 'anon_select', 'anon_update',
                'authenticated_usage', 'authenticated_select', 'authenticated_update',
            ] as $privilege) {
                $this->assertSame(0, (int) $sequence->{$privilege});
            }
        }
    }
}
