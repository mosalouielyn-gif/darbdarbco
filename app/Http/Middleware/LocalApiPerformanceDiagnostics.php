<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Events\Dispatcher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Log\LogManager;
use Illuminate\Support\Facades\Event;
use Symfony\Component\HttpFoundation\Response;
use WeakMap;

class LocalApiPerformanceDiagnostics
{
    private const CAPTURE_ATTRIBUTE = 'local_api_performance_capture';

    /** @var list<string> */
    private const ALLOWED_PATHS = [
        'api/session',
        'api/app-data',
        'api/harvest-records',
        'api/production-box-records',
        'api/restock-request-notifications',
        'api/payroll-slips/statistics',
    ];

    private const SUPPORTED_ROLES = [
        'production_clerk',
        'inventory_bookkeeper',
        'payroll_personnel',
        'finance_officer',
        'manager_admin',
    ];

    /** @var WeakMap<Dispatcher, true>|null */
    private static ?WeakMap $observedDispatchers = null;

    /**
     * Measure only explicitly opted-in local dashboard GET requests.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $capture = $request->attributes->get(self::CAPTURE_ATTRIBUTE);

        if ($capture instanceof \stdClass) {
            $startedAt = hrtime(true);

            try {
                return $next($request);
            } finally {
                $capture->handlerPipelineMs = (hrtime(true) - $startedAt) / 1_000_000;
            }
        }

        if (! $this->isOptedInLocalGet($request)) {
            return $next($request);
        }

        $capture = (object) [
            'startedAt' => hrtime(true),
            'requestId' => bin2hex(random_bytes(16)),
            'databaseCallCount' => 0,
            'databaseTimeMs' => 0.0,
            'queryCategories' => [],
            'schemaMetadataQueryCount' => 0,
            'schemaMetadataQueryShapes' => [],
            'sessionQueryCount' => 0,
            'sessionQueryTimeMs' => 0.0,
            'statusCode' => null,
            'responseBytes' => 0,
            'handlerPipelineMs' => null,
            'role' => $request->attributes->get('authenticated_role'),
        ];

        $request->attributes->set(self::CAPTURE_ATTRIBUTE, $capture);
        try {
            $this->registerQueryListener();
        } catch (\Throwable) {
            // A diagnostic listener failure must not affect the dashboard request.
        }

        try {
            $response = $next($request);
            $response->headers->set('X-Local-Perf-Request-ID', $capture->requestId);
            $capture->statusCode = $response->getStatusCode();
            $capture->responseBytes = strlen((string) $response->getContent());

            if ($capture->role === null && $request->path() === 'api/session' && $response instanceof JsonResponse) {
                $capture->role = $response->getData(true)['user']['role'] ?? null;
            }

            return $response;
        } finally {
            $requestDurationMs = (hrtime(true) - $capture->startedAt) / 1_000_000;

            try {
                $this->writeDiagnostic($request, $capture, $requestDurationMs);
            } catch (\Throwable) {
                // Diagnostic processing must never change the dashboard response.
            } finally {
                $request->attributes->remove(self::CAPTURE_ATTRIBUTE);
            }
        }
    }

    private function isOptedInLocalGet(Request $request): bool
    {
        return app()->environment('local')
            && $request->isMethod('GET')
            && $request->query('_perf_diag') === '1'
            && in_array($request->path(), self::ALLOWED_PATHS, true);
    }

    private function registerQueryListener(): void
    {
        $dispatcher = Event::getFacadeRoot();

        if (! $dispatcher instanceof Dispatcher) {
            return;
        }

        self::$observedDispatchers ??= new WeakMap;

        if (isset(self::$observedDispatchers[$dispatcher])) {
            return;
        }

        Event::listen(QueryExecuted::class, static function (QueryExecuted $query): void {
            try {
                $request = app('request');
                $capture = $request->attributes->get(self::CAPTURE_ATTRIBUTE);

                if (! $capture instanceof \stdClass) {
                    return;
                }

                self::recordQuery($capture, $query);
            } catch (\Throwable) {
                return;
            }
        });

        self::$observedDispatchers[$dispatcher] = true;
    }

    private static function recordQuery(\stdClass $capture, QueryExecuted $query): void
    {
        $durationMs = max(0.0, (float) $query->time);
        $category = self::normalizedQueryCategory($query->sql);
        $capture->databaseCallCount++;
        $capture->databaseTimeMs += $durationMs;

        if (str_starts_with($category, 'schema_metadata:')) {
            $capture->schemaMetadataQueryCount++;
            $queryShape = hash('sha256', self::normalizedQueryShape($query->sql));
            $capture->schemaMetadataQueryShapes[$queryShape] = ($capture->schemaMetadataQueryShapes[$queryShape] ?? 0) + 1;
        }

        if (preg_match('/^[a-z]+:sessions$/', $category) === 1) {
            $capture->sessionQueryCount++;
            $capture->sessionQueryTimeMs += $durationMs;
        }

        $capture->queryCategories[$category] ??= [
            'count' => 0,
            'totalMs' => 0.0,
            'maxMs' => 0.0,
        ];
        $capture->queryCategories[$category]['count']++;
        $capture->queryCategories[$category]['totalMs'] += $durationMs;
        $capture->queryCategories[$category]['maxMs'] = max(
            $capture->queryCategories[$category]['maxMs'],
            $durationMs,
        );
    }

    private static function normalizedQueryCategory(string $sql): string
    {
        if (preg_match('/\b(information_schema|pg_attribute|pg_class|pg_constraint|pg_indexes|pg_namespace)\b/i', $sql, $match) === 1) {
            return 'schema_metadata:'.strtolower($match[1]);
        }

        preg_match('/^\s*(select|insert|update|delete|with)\b/i', $sql, $operationMatch);
        preg_match('/\b(?:from|join|into|update)\s+(?:(?:"?public"?)\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?/i', $sql, $tableMatch);

        $operation = strtolower($operationMatch[1] ?? 'other');
        $table = strtolower($tableMatch[1] ?? 'other');

        return $operation.':'.$table;
    }

    private static function normalizedQueryShape(string $sql): string
    {
        $withoutStringLiterals = preg_replace("/'(?:''|[^'])*'/", '?', $sql) ?? $sql;
        $withoutNumericLiterals = preg_replace('/\b\d+(?:\.\d+)?\b/', '?', $withoutStringLiterals) ?? $withoutStringLiterals;

        return strtolower(trim(preg_replace('/\s+/', ' ', $withoutNumericLiterals) ?? $withoutNumericLiterals));
    }

    private function writeDiagnostic(Request $request, \stdClass $capture, float $requestDurationMs): void
    {
        $categories = [];
        foreach ($capture->queryCategories as $category => $summary) {
            $categories[] = [
                'category' => $category,
                'count' => $summary['count'],
                'total_ms' => round($summary['totalMs'], 2),
                'max_ms' => round($summary['maxMs'], 2),
            ];
        }

        usort($categories, static fn (array $left, array $right): int => $right['total_ms'] <=> $left['total_ms']);
        $categories = array_slice($categories, 0, 10);
        $repeatedSchemaMetadataChecks = array_sum(array_map(
            static fn (int $count): int => max(0, $count - 1),
            $capture->schemaMetadataQueryShapes,
        ));

        $userRole = $capture->role;
        $role = is_string($userRole) && in_array($userRole, self::SUPPORTED_ROLES, true) ? $userRole : null;
        $payload = [
            'request_id' => $capture->requestId,
            'path' => $request->path(),
            'role' => $role,
            'status_code' => $capture->statusCode,
            'request_pipeline_ms' => round($requestDurationMs, 2),
            'post_authorization_handler_ms' => $capture->handlerPipelineMs === null
                ? null
                : round($capture->handlerPipelineMs, 2),
            'pre_handler_pipeline_ms' => $capture->handlerPipelineMs === null
                ? null
                : round(max(0.0, $requestDurationMs - $capture->handlerPipelineMs), 2),
            'database_call_count' => $capture->databaseCallCount,
            'database_call_time_ms' => round($capture->databaseTimeMs, 2),
            'unaccounted_request_time_ms' => round(max(0.0, $requestDurationMs - $capture->databaseTimeMs), 2),
            'schema_metadata_query_count' => $capture->schemaMetadataQueryCount,
            'repeated_schema_metadata_checks' => $repeatedSchemaMetadataChecks,
            'session_query_count' => $capture->sessionQueryCount,
            'session_query_time_ms' => round($capture->sessionQueryTimeMs, 2),
            'slowest_normalized_query_categories' => $categories,
            'response_bytes' => $capture->responseBytes,
        ];

        try {
            /** @var LogManager $logManager */
            $logManager = app(LogManager::class);
            $logManager->build([
                'driver' => 'single',
                'path' => storage_path('logs/api-performance-diagnostics.log'),
                'level' => 'info',
            ])->info('local_api_performance', $payload);
        } catch (\Throwable) {
            // Diagnostic logging must never affect a dashboard response.
        }
    }
}
