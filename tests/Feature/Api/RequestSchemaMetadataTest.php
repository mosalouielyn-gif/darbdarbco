<?php

namespace Tests\Feature\Api;

use App\Http\RequestSchemaMetadata;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class RequestSchemaMetadataTest extends TestCase
{
    use RefreshDatabase;

    public function test_schema_lookups_are_reused_for_one_request_and_refreshed_for_the_next(): void
    {
        Schema::create('schema_metadata_probe', function (Blueprint $table): void {
            $table->id();
            $table->string('label');
        });

        $queries = [];
        DB::listen(function (QueryExecuted $query) use (&$queries): void {
            $queries[] = [
                'sql' => strtolower($query->sql),
                'bindings' => array_map('strval', $query->bindings),
            ];
        });

        $firstRequest = Request::create('/api/app-data', 'GET');
        $firstMetadata = RequestSchemaMetadata::forRequest($firstRequest);

        $this->assertSame($firstMetadata, RequestSchemaMetadata::forRequest($firstRequest));
        $this->assertTrue($firstMetadata->hasTable('schema_metadata_probe'));
        $firstTableLookupCount = $this->countMetadataQueries($queries, 'sqlite_master', 'schema_metadata_probe');
        $this->assertTrue($firstMetadata->hasTable('schema_metadata_probe'));
        $this->assertSame(
            $firstTableLookupCount,
            $this->countMetadataQueries($queries, 'sqlite_master', 'schema_metadata_probe'),
            'A repeated table lookup in one request should not query the schema again.',
        );

        $this->assertTrue($firstMetadata->hasColumn('schema_metadata_probe', 'label'));
        $firstColumnLookupCount = $this->countMetadataQueries($queries, 'pragma_table_xinfo', 'schema_metadata_probe');
        $this->assertFalse($firstMetadata->hasColumn('schema_metadata_probe', 'missing_column'));
        $this->assertSame(['id', 'label'], array_map(strtolower(...), $firstMetadata->getColumnListing('schema_metadata_probe')));

        $this->assertSame(
            $firstColumnLookupCount,
            $this->countMetadataQueries($queries, 'pragma_table_xinfo', 'schema_metadata_probe'),
            'Repeated column lookups in one request should not query the schema again.',
        );
        $this->assertGreaterThan(0, $firstTableLookupCount);
        $this->assertGreaterThan(0, $firstColumnLookupCount);

        $secondRequest = Request::create('/api/app-data', 'GET');
        $secondMetadata = RequestSchemaMetadata::forRequest($secondRequest);

        $this->assertNotSame($firstMetadata, $secondMetadata);
        $tableQueriesBeforeSecondRequest = $this->countMetadataQueries($queries, 'sqlite_master', 'schema_metadata_probe');
        $columnQueriesBeforeSecondRequest = $this->countMetadataQueries($queries, 'pragma_table_xinfo', 'schema_metadata_probe');
        $this->assertTrue($secondMetadata->hasTable('schema_metadata_probe'));
        $tableQueriesAfterSecondRequest = $this->countMetadataQueries($queries, 'sqlite_master', 'schema_metadata_probe');
        $this->assertTrue($secondMetadata->hasTable('schema_metadata_probe'));
        $this->assertSame(
            $tableQueriesAfterSecondRequest,
            $this->countMetadataQueries($queries, 'sqlite_master', 'schema_metadata_probe'),
            'Repeated table lookups in the second request should use its request-scoped cache.',
        );

        $this->assertTrue($secondMetadata->hasColumn('schema_metadata_probe', 'label'));
        $columnQueriesAfterSecondRequest = $this->countMetadataQueries($queries, 'pragma_table_xinfo', 'schema_metadata_probe');
        $this->assertTrue($secondMetadata->hasColumn('schema_metadata_probe', 'label'));
        $this->assertSame(
            $columnQueriesAfterSecondRequest,
            $this->countMetadataQueries($queries, 'pragma_table_xinfo', 'schema_metadata_probe'),
            'Repeated column lookups in the second request should use its request-scoped cache.',
        );

        $this->assertGreaterThan($tableQueriesBeforeSecondRequest, $tableQueriesAfterSecondRequest);
        $this->assertGreaterThan($columnQueriesBeforeSecondRequest, $columnQueriesAfterSecondRequest);
    }

    /**
     * @param  list<array{sql: string, bindings: list<string>}>  $queries
     */
    private function countMetadataQueries(array $queries, string $querySource, string $table): int
    {
        return count(array_filter(
            $queries,
            static fn (array $query): bool => str_contains($query['sql'], $querySource)
                && (str_contains($query['sql'], $table) || in_array($table, $query['bindings'], true)),
        ));
    }
}
