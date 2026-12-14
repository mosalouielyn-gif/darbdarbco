<?php

namespace Tests\Unit;

use App\Services\PayrollDemoApprovalPolicy;
use PHPUnit\Framework\TestCase;

class PayrollDemoApprovalPolicyTest extends TestCase
{
    public function test_demo_approval_requires_an_explicit_local_opt_in_and_exact_supabase_identity(): void
    {
        $policy = new PayrollDemoApprovalPolicy;
        $context = [
            'enabled' => true,
            'environment' => 'local',
            'driver' => 'pgsql',
            'database' => 'postgres',
            'host' => 'aws-1-ap-northeast-1.pooler.supabase.com',
            'username' => 'postgres.dejuhcdoofxjugygtvlh',
            'project_ref' => 'dejuhcdoofxjugygtvlh',
        ];

        $this->assertTrue($policy->isAuthorizedFor($context));

        foreach ([
            ['enabled' => false],
            ['environment' => 'production'],
            ['driver' => 'sqlite'],
            ['database' => 'other'],
            ['host' => 'db.production.example.com'],
            ['username' => 'postgres.otherprojectref000000'],
            ['project_ref' => 'otherprojectref000000'],
        ] as $override) {
            $this->assertFalse($policy->isAuthorizedFor(array_merge($context, $override)));
        }
    }

    public function test_demo_approval_audit_is_explicitly_labeled_as_non_official_policy_authorization(): void
    {
        $description = (new PayrollDemoApprovalPolicy)->approvalAuditDescription(
            'BP-DEMO-001',
            'Capstone demonstration',
            demoOnly: true,
        );

        $this->assertStringContainsString('CAPSTONE DEMO ONLY', $description);
        $this->assertStringContainsString('proposed HALF_UP 2-decimal settlement policy', $description);
        $this->assertStringContainsString('not official DARBCO financial-policy authorization', $description);
        $this->assertStringContainsString('Capstone demonstration', $description);
    }

    public function test_negative_net_calculation_review_audit_does_not_claim_financial_settlement(): void
    {
        $description = (new PayrollDemoApprovalPolicy)->approvalAuditDescription(
            'BP-DEMO-NEGATIVE-001',
            null,
            demoOnly: true,
            calculationReviewOnly: true,
        );

        $this->assertStringContainsString('CAPSTONE DEMO ONLY', $description);
        $this->assertStringContainsString('negative-net calculation review only', $description);
        $this->assertStringContainsString('No financial settlement was performed', $description);
        $this->assertStringContainsString('any outstanding material credit balances remain unchanged', $description);
        $this->assertStringContainsString('provisional settlement policy is not officially approved', $description);
    }
}
