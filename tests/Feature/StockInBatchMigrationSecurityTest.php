<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Mockery;
use Tests\TestCase;

class StockInBatchMigrationSecurityTest extends TestCase
{
    public function test_postgres_migration_enables_rls_and_revokes_public_api_roles_from_only_the_batch_table_and_sequence(): void
    {
        $connection = Mockery::mock();
        $connection->shouldReceive('getDriverName')->once()->andReturn('pgsql');

        $roleQuery = Mockery::mock();
        $roleQuery->shouldReceive('whereIn')
            ->once()
            ->with('rolname', ['anon', 'authenticated'])
            ->andReturnSelf();
        $roleQuery->shouldReceive('pluck')
            ->once()
            ->with('rolname')
            ->andReturn(collect(['anon', 'authenticated']));

        Schema::shouldReceive('create')
            ->once()
            ->with('stock_in_batches', Mockery::on(fn (mixed $callback): bool => $callback instanceof \Closure));

        DB::shouldReceive('connection')->once()->andReturn($connection);
        DB::shouldReceive('table')->once()->with('pg_roles')->andReturn($roleQuery);
        DB::shouldReceive('statement')
            ->once()
            ->with('ALTER TABLE public.stock_in_batches ENABLE ROW LEVEL SECURITY')
            ->andReturnTrue();
        DB::shouldReceive('statement')
            ->once()
            ->with('REVOKE ALL PRIVILEGES ON TABLE public.stock_in_batches FROM PUBLIC, anon, authenticated')
            ->andReturnTrue();
        DB::shouldReceive('statement')
            ->once()
            ->with('REVOKE ALL PRIVILEGES ON SEQUENCE public.stock_in_batches_id_seq FROM PUBLIC, anon, authenticated')
            ->andReturnTrue();

        $migration = require database_path('migrations/2026_11_23_041732_create_stock_in_batches_table.php');
        $migration->up();
    }
}
