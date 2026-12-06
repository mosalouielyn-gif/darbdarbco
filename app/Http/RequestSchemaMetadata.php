<?php

namespace App\Http;

use Illuminate\Database\Connection;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class RequestSchemaMetadata
{
    private const REQUEST_ATTRIBUTE = 'request_schema_metadata';

    /** @var array<string, bool> */
    private array $tables = [];

    /** @var array<string, list<string>> */
    private array $columns = [];

    private function __construct(private readonly Connection $connection) {}

    public static function forRequest(Request $request): self
    {
        $connection = DB::connection();
        $metadata = $request->attributes->get(self::REQUEST_ATTRIBUTE);

        if ($metadata instanceof self && $metadata->connection === $connection) {
            return $metadata;
        }

        $metadata = new self($connection);
        $request->attributes->set(self::REQUEST_ATTRIBUTE, $metadata);

        return $metadata;
    }

    public function hasTable(string $table): bool
    {
        if (! array_key_exists($table, $this->tables)) {
            $this->tables[$table] = $this->connection->getSchemaBuilder()->hasTable($table);
        }

        return $this->tables[$table];
    }

    public function hasColumn(string $table, string $column): bool
    {
        return in_array(
            strtolower($column),
            array_map(strtolower(...), $this->getColumnListing($table)),
            true,
        );
    }

    /** @return list<string> */
    public function getColumnListing(string $table): array
    {
        if (! array_key_exists($table, $this->columns)) {
            $this->columns[$table] = $this->connection->getSchemaBuilder()->getColumnListing($table);
        }

        return $this->columns[$table];
    }
}
