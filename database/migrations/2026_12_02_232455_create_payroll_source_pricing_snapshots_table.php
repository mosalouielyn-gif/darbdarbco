<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const SOURCE_CATEGORIES = [
        'class_a_big_hands',
        'class_a_small_hands',
        'class_a_cps',
        'class_b_big_hands',
        'class_b_small_hands',
        'class_b_cps',
        'special',
    ];

    /**
     * Run the migrations.
     */
    public function up(): void
    {
        $this->assertPrerequisites();

        Schema::create('payroll_source_pricing_snapshots', function (Blueprint $table): void {
            $this->defineSnapshotSchema($table);
        });

        $this->installAppendOnlyGuards();
    }

    public function defineSnapshotSchema(Blueprint $table): void
    {
        $table->id();
        $table->foreignId('payroll_slip_production_source_id');
        $table->unsignedInteger('revision_number');
        $table->date('source_production_date');

        foreach (self::SOURCE_CATEGORIES as $category) {
            $table->unsignedInteger("{$category}_quantity");
        }

        $table->foreignId('payroll_box_rate_version_id');
        $table->decimal('usd_to_php_rate_snapshot', 18, 8);

        foreach (self::SOURCE_CATEGORIES as $category) {
            $table->decimal("{$category}_usd_price_snapshot", 18, 6);
            $table->decimal("{$category}_php_unit_rate_snapshot", 36, 14);
            $table->decimal("{$category}_php_earnings", 46, 14);
        }

        $table->decimal('source_gross_php', 47, 14);
        $table->string('calculation_rule_id', 64);
        $table->foreignId('created_by')->nullable();
        $table->string('created_by_name');
        $table->text('correction_reason')->nullable();
        $table->timestamp('created_at')->useCurrent();

        $table->foreign('payroll_slip_production_source_id', 'payroll_src_price_alloc_fk')
            ->references('id')
            ->on('payroll_slip_production_sources')
            ->restrictOnDelete();
        $table->foreign('payroll_box_rate_version_id', 'payroll_src_price_rate_fk')
            ->references('id')
            ->on('payroll_box_rate_versions')
            ->restrictOnDelete();
        $table->foreign('created_by', 'payroll_src_price_actor_fk')
            ->references('id')
            ->on('users')
            ->nullOnDelete();

        $table->unique(
            ['payroll_slip_production_source_id', 'revision_number'],
            'payroll_src_price_alloc_revision_unique',
        );
        $table->index('payroll_box_rate_version_id', 'payroll_src_price_rate_version_index');
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (Schema::hasTable('payroll_source_pricing_snapshots')
            && DB::table('payroll_source_pricing_snapshots')->exists()) {
            throw new RuntimeException('Pricing snapshot history cannot be rolled back after revisions have been recorded.');
        }

        Schema::dropIfExists('payroll_source_pricing_snapshots');

        if (DB::connection()->getDriverName() === 'pgsql') {
            DB::unprepared('DROP FUNCTION IF EXISTS payroll_source_pricing_snapshots_prevent_mutation()');
        }
    }

    private function assertPrerequisites(): void
    {
        foreach ([
            'users',
            'payroll_slips',
            'payroll_slip_production_sources',
            'payroll_box_rate_versions',
        ] as $table) {
            if (! Schema::hasTable($table)) {
                throw new RuntimeException("The {$table} table must exist before payroll pricing snapshots can be created.");
            }
        }

        foreach (['id', 'source_table', 'source_record_id'] as $column) {
            if (! Schema::hasColumn('payroll_slip_production_sources', $column)) {
                throw new RuntimeException('The payroll source allocation table is missing required identity columns.');
            }
        }

        $hasUniqueSourceAllocation = collect(Schema::getIndexes('payroll_slip_production_sources'))
            ->contains(static fn (array $index): bool => ($index['unique'] ?? false)
                && ($index['columns'] ?? []) === ['source_table', 'source_record_id']);

        if (! $hasUniqueSourceAllocation) {
            throw new RuntimeException('The payroll source allocation uniqueness migration must be applied before pricing snapshots are created.');
        }
    }

    private function installAppendOnlyGuards(): void
    {
        $driver = DB::connection()->getDriverName();

        if ($driver === 'pgsql') {
            DB::unprepared(<<<'SQL'
                CREATE FUNCTION payroll_source_pricing_snapshots_prevent_mutation()
                RETURNS trigger AS $$
                BEGIN
                    RAISE EXCEPTION 'Pricing snapshots are immutable. Insert a new revision instead.';
                END;
                $$ LANGUAGE plpgsql
                SQL);
            DB::unprepared(<<<'SQL'
                CREATE TRIGGER payroll_source_pricing_snapshots_immutable
                BEFORE UPDATE OR DELETE ON payroll_source_pricing_snapshots
                FOR EACH ROW EXECUTE FUNCTION payroll_source_pricing_snapshots_prevent_mutation()
                SQL);

            return;
        }

        if ($driver === 'sqlite') {
            DB::unprepared(<<<'SQL'
                CREATE TRIGGER payroll_source_pricing_snapshots_no_update
                BEFORE UPDATE ON payroll_source_pricing_snapshots
                BEGIN
                    SELECT RAISE(ABORT, 'Pricing snapshots are immutable. Insert a new revision instead.');
                END
                SQL);
            DB::unprepared(<<<'SQL'
                CREATE TRIGGER payroll_source_pricing_snapshots_no_delete
                BEFORE DELETE ON payroll_source_pricing_snapshots
                BEGIN
                    SELECT RAISE(ABORT, 'Pricing snapshots are immutable. Insert a new revision instead.');
                END
                SQL);

            return;
        }

        if (in_array($driver, ['mysql', 'mariadb'], true)) {
            DB::unprepared(<<<'SQL'
                CREATE TRIGGER payroll_source_pricing_snapshots_no_update
                BEFORE UPDATE ON payroll_source_pricing_snapshots
                FOR EACH ROW
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Pricing snapshots are immutable. Insert a new revision instead.'
                SQL);
            DB::unprepared(<<<'SQL'
                CREATE TRIGGER payroll_source_pricing_snapshots_no_delete
                BEFORE DELETE ON payroll_source_pricing_snapshots
                FOR EACH ROW
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Pricing snapshots are immutable. Insert a new revision instead.'
                SQL);

            return;
        }

        if ($driver === 'sqlsrv') {
            DB::unprepared(<<<'SQL'
                CREATE TRIGGER payroll_source_pricing_snapshots_immutable
                ON payroll_source_pricing_snapshots
                INSTEAD OF UPDATE, DELETE AS
                BEGIN
                    THROW 51000, 'Pricing snapshots are immutable. Insert a new revision instead.', 1;
                END
                SQL);

            return;
        }

        throw new RuntimeException("Append-only payroll pricing snapshots are not supported on the {$driver} database driver.");
    }
};
