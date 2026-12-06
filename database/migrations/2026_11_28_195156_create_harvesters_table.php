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
        if (! Schema::hasTable('users') || ! Schema::hasTable('harvest_records') || ! Schema::hasColumn('harvest_records', 'harvester_name')) {
            throw new LogicException('The existing users and harvest_records schema is required before creating the harvester master table.');
        }

        if (Schema::hasTable('harvesters') || Schema::hasColumn('harvest_records', 'harvester_id')) {
            throw new LogicException('A harvesters table or harvest_records.harvester_id already exists; inspect the existing schema before applying this migration.');
        }

        $userIdType = $this->normalizeUserIdTypeForForeignKey(Schema::getColumnType('users', 'id'));

        Schema::create('harvesters', function (Blueprint $table) use ($userIdType): void {
            $table->id();
            $table->string('code')->unique();
            $table->string('full_name');
            $table->string('first_name', 120)->nullable();
            $table->string('middle_name', 120)->nullable();
            $table->string('last_name', 120)->nullable();
            $table->string('contact_number')->nullable();
            $table->text('address')->nullable();
            $table->boolean('is_active')->default(true);

            if ($userIdType === 'integer') {
                $table->unsignedInteger('source_user_id')->nullable()->unique();
            } else {
                $table->unsignedBigInteger('source_user_id')->nullable()->unique();
            }

            $table->foreign('source_user_id')->references('id')->on('users')->nullOnDelete();
            $table->timestamps();
        });

        Schema::table('harvest_records', function (Blueprint $table): void {
            $table->foreignId('harvester_id')->nullable();
            $table->index('harvester_id', 'harvest_records_harvester_id_index');
            $table->foreign('harvester_id')->references('id')->on('harvesters')->nullOnDelete();
        });

        if (DB::connection()->getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE public.harvesters ENABLE ROW LEVEL SECURITY');

            $roles = DB::table('pg_roles')
                ->whereIn('rolname', ['anon', 'authenticated'])
                ->pluck('rolname')
                ->all();
            $grantees = implode(', ', array_merge(['PUBLIC'], $roles));

            DB::statement("REVOKE ALL PRIVILEGES ON TABLE public.harvesters FROM {$grantees}");
            DB::statement("REVOKE ALL PRIVILEGES ON SEQUENCE public.harvesters_id_seq FROM {$grantees}");
        }
    }

    public function normalizeUserIdTypeForForeignKey(string $databaseType): string
    {
        $normalizedType = strtolower($databaseType);

        return match ($normalizedType) {
            'int4', 'integer' => 'integer',
            'bigint' => 'bigint',
            default => throw new LogicException("The users.id column type [{$normalizedType}] is not supported for the legacy Harvester mapping."),
        };
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (DB::table('harvesters')->exists() || DB::table('harvest_records')->whereNotNull('harvester_id')->exists()) {
            throw new LogicException('This migration cannot be rolled back after Harvester master records or linked harvest records have been saved.');
        }

        Schema::table('harvest_records', function (Blueprint $table): void {
            $table->dropIndex('harvest_records_harvester_id_index');
            $table->dropConstrainedForeignId('harvester_id');
        });

        Schema::drop('harvesters');
    }
};
