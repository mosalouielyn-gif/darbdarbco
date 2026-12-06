<?php

namespace App\Notifications;

use Illuminate\Notifications\Notification;

class RestockRequestSubmitted extends Notification
{
    /** @param array<string, int|float|string|null> $data */
    public function __construct(private readonly array $data) {}

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    /** @return array<string, int|float|string|null> */
    public function toDatabase(object $notifiable): array
    {
        return $this->data;
    }
}
