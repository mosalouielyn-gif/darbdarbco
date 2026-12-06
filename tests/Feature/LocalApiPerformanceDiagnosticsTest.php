<?php

namespace Tests\Feature;

use App\Http\Middleware\LocalApiPerformanceDiagnostics;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Http\Request;
use Illuminate\Log\LogManager;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Mockery;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

class LocalApiPerformanceDiagnosticsTest extends TestCase
{
    public function test_opted_in_local_get_records_safe_metrics_without_altering_the_response(): void
    {
        $this->app['env'] = 'local';
        $request = Request::create('/api/app-data?_perf_diag=1', 'GET');
        $this->app->instance('request', $request);
        $loggedPayload = null;

        $logger = Mockery::mock(LoggerInterface::class);
        $logger->shouldReceive('info')
            ->once()
            ->with('local_api_performance', Mockery::on(function (array $payload) use (&$loggedPayload): bool {
                $loggedPayload = $payload;

                return true;
            }));

        $logManager = Mockery::mock(LogManager::class);
        $logManager->shouldReceive('build')->once()->andReturn($logger);
        $this->app->instance(LogManager::class, $logManager);

        $routeMiddleware = new LocalApiPerformanceDiagnostics;
        $globalMiddleware = new LocalApiPerformanceDiagnostics;
        $response = $globalMiddleware->handle($request, function ($request) use ($routeMiddleware): Response {
            return $routeMiddleware->handle($request, function (): Response {
                DB::select('select ? as private_value', ['sensitive query value']);

                return response('unchanged dashboard response', 200);
            });
        });

        $this->assertSame('unchanged dashboard response', $response->getContent());
        $this->assertSame(200, $response->getStatusCode());
        $requestId = $response->headers->get('X-Local-Perf-Request-ID');
        $this->assertMatchesRegularExpression('/^[a-f0-9]{32}$/', (string) $requestId);
        $this->assertIsArray($loggedPayload);
        $this->assertSame($requestId, $loggedPayload['request_id']);
        $this->assertSame('api/app-data', $loggedPayload['path']);
        $this->assertSame(1, $loggedPayload['database_call_count']);
        $this->assertSame(1, $loggedPayload['slowest_normalized_query_categories'][0]['count']);
        $this->assertSame('select:other', $loggedPayload['slowest_normalized_query_categories'][0]['category']);
        $this->assertSame(strlen('unchanged dashboard response'), $loggedPayload['response_bytes']);
        $this->assertGreaterThanOrEqual(0, $loggedPayload['request_pipeline_ms']);
        $this->assertGreaterThanOrEqual(0, $loggedPayload['post_authorization_handler_ms']);
        $this->assertStringNotContainsString('sensitive query value', json_encode($loggedPayload));
        $this->assertStringNotContainsString('select ? as private_value', json_encode($loggedPayload));
    }

    public function test_unselected_or_non_local_requests_do_not_emit_diagnostics(): void
    {
        $logManager = Mockery::mock(LogManager::class);
        $logManager->shouldNotReceive('build');
        $this->app->instance(LogManager::class, $logManager);

        $middleware = new LocalApiPerformanceDiagnostics;
        $this->app['env'] = 'local';
        $ordinaryRequest = Request::create('/api/app-data', 'GET');
        $ordinaryResponse = $middleware->handle($ordinaryRequest, fn (): Response => response('ordinary', 200));

        $this->app['env'] = 'production';
        $optedInRequest = Request::create('/api/app-data?_perf_diag=1', 'GET');
        $optedInResponse = $middleware->handle($optedInRequest, fn (): Response => response('not sampled', 200));

        $this->assertSame('ordinary', $ordinaryResponse->getContent());
        $this->assertNull($ordinaryResponse->headers->get('X-Local-Perf-Request-ID'));
        $this->assertSame('not sampled', $optedInResponse->getContent());
        $this->assertNull($optedInResponse->headers->get('X-Local-Perf-Request-ID'));
    }

    public function test_schema_query_events_are_aggregated_without_logging_their_bindings(): void
    {
        $this->app['env'] = 'local';
        $request = Request::create('/api/app-data?_perf_diag=1', 'GET');
        $this->app->instance('request', $request);
        $loggedPayload = null;

        $logger = Mockery::mock(LoggerInterface::class);
        $logger->shouldReceive('info')
            ->once()
            ->with('local_api_performance', Mockery::on(function (array $payload) use (&$loggedPayload): bool {
                $loggedPayload = $payload;

                return true;
            }));

        $logManager = Mockery::mock(LogManager::class);
        $logManager->shouldReceive('build')->once()->andReturn($logger);
        $this->app->instance(LogManager::class, $logManager);

        $response = (new LocalApiPerformanceDiagnostics)->handle($request, function (): Response {
            $connection = DB::connection();
            Event::dispatch(new QueryExecuted('select * from pg_catalog.pg_attribute where attname = ?', ['confidential_column'], 4.5, $connection));
            Event::dispatch(new QueryExecuted('select * from pg_catalog.pg_attribute where attname = ?', ['another_private_column'], 3.0, $connection));

            return response('measured', 200);
        });

        $this->assertSame('measured', $response->getContent());
        $this->assertIsArray($loggedPayload);
        $this->assertSame(2, $loggedPayload['schema_metadata_query_count']);
        $this->assertSame(1, $loggedPayload['repeated_schema_metadata_checks']);
        $this->assertSame('schema_metadata:pg_attribute', $loggedPayload['slowest_normalized_query_categories'][0]['category']);
        $this->assertStringNotContainsString('confidential_column', json_encode($loggedPayload));
        $this->assertStringNotContainsString('another_private_column', json_encode($loggedPayload));
        $this->assertStringNotContainsString('pg_attribute', $loggedPayload['path']);
    }
}
