<?php

namespace App\Exceptions;

use DomainException;

final class PayrollBoxRateResolutionException extends DomainException
{
    public const MISSING_RATE = 'missing_rate';

    public const AMBIGUOUS_EFFECTIVE_DATE = 'ambiguous_effective_date';

    public const ACTIVE_SELECTION_UNAVAILABLE = 'active_selection_unavailable';

    private function __construct(
        public readonly string $reason,
        public readonly string $productionDate,
        public readonly ?string $effectiveDate,
        string $message,
    ) {
        parent::__construct($message);
    }

    public static function missingRate(string $productionDate): self
    {
        return new self(
            self::MISSING_RATE,
            $productionDate,
            null,
            "No Box Rate Version applies to production date {$productionDate}.",
        );
    }

    public static function ambiguousEffectiveDate(string $productionDate, string $effectiveDate): self
    {
        return new self(
            self::AMBIGUOUS_EFFECTIVE_DATE,
            $productionDate,
            $effectiveDate,
            "Multiple Box Rate Versions share the latest applicable effective date {$effectiveDate} for production date {$productionDate}.",
        );
    }

    public static function activeSelectionUnavailable(string $productionDate): self
    {
        return new self(
            self::ACTIVE_SELECTION_UNAVAILABLE,
            $productionDate,
            null,
            "Active Box Rate selection is unavailable for production date {$productionDate}; the supersession migration is not deployed.",
        );
    }
}
