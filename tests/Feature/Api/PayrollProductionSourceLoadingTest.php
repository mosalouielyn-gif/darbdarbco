<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class PayrollProductionSourceLoadingTest extends TestCase
{
    use RefreshDatabase;

    public function test_payroll_personnel_can_load_legacy_and_current_sources_for_a_beneficiary_and_period(): void
    {
        $this->createLegacyProductionTable();
        try {
            $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-LOAD-001');
            $otherBeneficiaryId = $this->createBeneficiary('BEN-SOURCE-LOAD-002');

            $legacyId = (int) DB::table('production_records')->insertGetId([
                'record_no' => 'PR-SOURCE-001',
                'beneficiary_id' => $beneficiaryId,
                'harvest_date' => '2026-12-03',
                'packing_date' => '2026-12-04',
                'class_a_big_hands' => 2,
                'class_a_small_hands' => 1,
                'class_a_cps' => 0,
                'class_b_big_hands' => 0,
                'class_b_small_hands' => 0,
                'class_b_cps' => 3,
                'special_total' => 4,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $currentId = (int) DB::table('production_box_records')->insertGetId([
                'record_no' => 'PBR-SOURCE-001',
                'production_date' => '2026-12-10',
                'beneficiary_id' => $beneficiaryId,
                'class_a_big_hands' => 5,
                'class_a_small_hands' => 0,
                'class_a_cps' => 1,
                'class_b_big_hands' => 0,
                'class_b_small_hands' => 2,
                'class_b_cps' => 0,
                'special_product' => 6,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->assertSame($legacyId, $currentId);
            DB::table('production_box_records')->insert([
                'record_no' => 'PBR-SOURCE-OUTSIDE',
                'production_date' => '2026-11-30',
                'beneficiary_id' => $beneficiaryId,
                'class_a_big_hands' => 50,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('production_box_records')->insert([
                'record_no' => 'PBR-SOURCE-OTHER',
                'production_date' => '2026-12-11',
                'beneficiary_id' => $otherBeneficiaryId,
                'class_a_big_hands' => 50,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $this->actAsPayrollPersonnel();

            $response = $this->getJson('/api/payroll-production-sources?'.http_build_query([
                'beneficiary_id' => $beneficiaryId,
                'payroll_period' => 'December 1-15, 2026',
            ]))->assertOk()->assertJsonCount(2, 'data');

            $this->assertContains([
                'source_table' => 'production_records',
                'id' => $legacyId,
                'record_no' => 'PR-SOURCE-001',
                'beneficiary_id' => $beneficiaryId,
                'harvest_date' => '2026-12-03',
                'packing_date' => '2026-12-04',
                'beneficiary_name' => null,
                'class_a_big_hands' => 2,
                'class_a_small_hands' => 1,
                'class_a_cps' => 0,
                'class_b_big_hands' => 0,
                'class_b_small_hands' => 0,
                'class_b_cps' => 3,
                'special_total' => 4,
            ], $response->json('data'));
            $this->assertContains([
                'source_table' => 'production_box_records',
                'id' => $currentId,
                'record_no' => 'PBR-SOURCE-001',
                'beneficiary_id' => $beneficiaryId,
                'harvest_date' => '2026-12-10',
                'packing_date' => '2026-12-10',
                'beneficiary_name' => null,
                'class_a_big_hands' => 5,
                'class_a_small_hands' => 0,
                'class_a_cps' => 1,
                'class_b_big_hands' => 0,
                'class_b_small_hands' => 2,
                'class_b_cps' => 0,
                'special_total' => 6,
            ], $response->json('data'));
        } finally {
            Schema::dropIfExists('production_records');
        }
    }

    public function test_source_loading_cursor_retrieves_more_than_one_hundred_records_without_omissions(): void
    {
        $this->createLegacyProductionTable();
        try {
            $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-LOAD-003');
            $timestamps = now();
            $records = [];

            for ($index = 1; $index <= 101; $index++) {
                $records[] = [
                    'record_no' => 'PR-SOURCE-PAGE-'.$index,
                    'beneficiary_id' => $beneficiaryId,
                    'harvest_date' => '2026-12-05',
                    'packing_date' => '2026-12-05',
                    'class_a_big_hands' => $index,
                    'class_a_small_hands' => 0,
                    'class_a_cps' => 0,
                    'class_b_big_hands' => 0,
                    'class_b_small_hands' => 0,
                    'class_b_cps' => 0,
                    'special_total' => 0,
                    'created_at' => $timestamps,
                    'updated_at' => $timestamps,
                ];
            }
            DB::table('production_records')->insert($records);
            $this->actAsPayrollPersonnel();

            $query = [
                'beneficiary_id' => $beneficiaryId,
                'payroll_period' => 'December 1-15, 2026',
                'per_page' => 100,
            ];
            $firstPage = $this->getJson('/api/payroll-production-sources?'.http_build_query($query))
                ->assertOk()
                ->assertJsonCount(100, 'data')
                ->assertJsonPath('has_more', true)
                ->json();

            $cursor = $firstPage['next_cursor'];
            $secondPage = $this->getJson('/api/payroll-production-sources?'.http_build_query([
                ...$query,
                'after_source_table' => $cursor['source_table'],
                'after_id' => $cursor['id'],
            ]))->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('has_more', false)->json();

            $sourceKeys = collect([...$firstPage['data'], ...$secondPage['data']])
                ->map(static fn (array $source): string => $source['source_table'].':'.$source['id'])
                ->all();

            $this->assertCount(101, array_unique($sourceKeys));
            $this->assertSame(101, count($sourceKeys));
        } finally {
            Schema::dropIfExists('production_records');
        }
    }

    public function test_payroll_production_sources_are_not_exposed_to_other_roles(): void
    {
        $user = User::factory()->create([
            'role' => 'inventory_bookkeeper',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');

        $this->getJson('/api/payroll-production-sources?beneficiary_id=1&payroll_period=December%201-15%2C%202026')
            ->assertForbidden();
    }

    private function createLegacyProductionTable(): void
    {
        if (Schema::hasTable('production_records')) {
            return;
        }

        Schema::create('production_records', function ($table): void {
            $table->id();
            $table->string('record_no')->nullable();
            $table->foreignId('beneficiary_id');
            $table->date('harvest_date')->nullable();
            $table->date('packing_date')->nullable();
            $table->unsignedInteger('class_a_big_hands')->default(0);
            $table->unsignedInteger('class_a_small_hands')->default(0);
            $table->unsignedInteger('class_a_cps')->default(0);
            $table->unsignedInteger('class_b_big_hands')->default(0);
            $table->unsignedInteger('class_b_small_hands')->default(0);
            $table->unsignedInteger('class_b_cps')->default(0);
            $table->unsignedInteger('special_total')->default(0);
            $table->timestamps();
        });
    }

    private function createBeneficiary(string $code): int
    {
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $activeColumn = Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';

        return (int) DB::table('beneficiaries')->insertGetId([
            $codeColumn => $code,
            $nameColumn => 'Source loading test beneficiary',
            $activeColumn => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function actAsPayrollPersonnel(): void
    {
        $user = User::factory()->create([
            'role' => 'payroll_personnel',
            'active' => true,
        ]);

        $this->actingAs($user, 'web');
    }
}
