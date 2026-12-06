<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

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

        DB::statement('ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY');

        $roles = DB::table('pg_roles')
            ->whereIn('rolname', ['anon', 'authenticated'])
            ->pluck('rolname')
            ->all();
        $grantees = implode(', ', array_merge(['PUBLIC'], $roles));

        DB::statement("REVOKE ALL PRIVILEGES ON TABLE public.notifications FROM {$grantees}");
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
            'This security migration is intentionally irreversible; restoring the previous table grants would expose notifications through the Data API.'
        );
    }
};
