<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('stock_in_batches', function (Blueprint $table): void {
            $table->id();
            $table->string('idempotency_key', 128)->unique();
            $table->char('payload_hash', 64);
            $table->string('receipt_no', 255)->index();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->json('result_json')->nullable();
            $table->timestamps();
        });

        if (DB::connection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE public.stock_in_batches ENABLE ROW LEVEL SECURITY');

            $roles = DB::table('pg_roles')
                ->whereIn('rolname', ['anon', 'authenticated'])
                ->pluck('rolname')
                ->all();
            $grantees = implode(', ', array_merge(['PUBLIC'], $roles));

            DB::statement("REVOKE ALL PRIVILEGES ON TABLE public.stock_in_batches FROM {$grantees}");
            DB::statement("REVOKE ALL PRIVILEGES ON SEQUENCE public.stock_in_batches_id_seq FROM {$grantees}");
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('stock_in_batches');
    }
};
