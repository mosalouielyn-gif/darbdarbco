<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

class PayrollDemoApprovalPolicy
{
    /**
     * @param  array{
     *     enabled: bool,
     *     environment: string,
     *     driver: string,
     *     database: string,
     *     host: string,
     *     username: string,
     *     project_ref: string
     * }  $context
     */
    public function isAuthorizedFor(array $context): bool
    {
        $projectRef = strtolower(trim($context['project_ref']));
        $host = strtolower(trim($context['host']));

        return $context['enabled'] === true
            && $context['environment'] === 'local'
            && $context['driver'] === 'pgsql'
            && $context['database'] === 'postgres'
            && preg_match('/\A[a-z0-9]{20}\z/', $projectRef) === 1
            && strtolower($context['username']) === "postgres.{$projectRef}"
            && str_ends_with($host, '.pooler.supabase.com');
    }

    public function isAuthorizedForCurrentConnection(): bool
    {
        $connection = DB::connection();
        $isIsolatedPhpUnitDatabase = defined('PHPUNIT_COMPOSER_INSTALL')
            && app()->environment('testing')
            && $connection->getDriverName() === 'sqlite'
            && $connection->getDatabaseName() === ':memory:';

        if ($isIsolatedPhpUnitDatabase) {
            return true;
        }

        return $this->isAuthorizedFor([
            'enabled' => (bool) config('services.darbco_capstone_demo_approval.enabled', false),
            'environment' => app()->environment(),
            'driver' => $connection->getDriverName(),
            'database' => $connection->getDatabaseName(),
            'host' => (string) $connection->getConfig('host'),
            'username' => (string) $connection->getConfig('username'),
            'project_ref' => (string) config('services.darbco_capstone_demo_approval.database_project_ref', ''),
        ]);
    }

    public function approvalAuditDescription(
        string $slipNo,
        ?string $remarks,
        bool $demoOnly,
        bool $calculationReviewOnly = false,
    ): string {
        if (! $demoOnly) {
            return $remarks ?? "Approved payroll slip {$slipNo}";
        }

        $description = $calculationReviewOnly
            ? "CAPSTONE DEMO ONLY: Payroll slip {$slipNo} was approved for negative-net calculation review only. No financial settlement was performed; any outstanding material credit balances remain unchanged. The provisional settlement policy is not officially approved."
            : "CAPSTONE DEMO ONLY: Payroll slip {$slipNo} was manager-approved using the proposed HALF_UP 2-decimal settlement policy. This is not official DARBCO financial-policy authorization.";

        if ($remarks !== null && trim($remarks) !== '') {
            $description .= " Manager remarks: {$remarks}";
        }

        return $description;
    }
}
