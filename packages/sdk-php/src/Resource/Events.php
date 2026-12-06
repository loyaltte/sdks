<?php

declare(strict_types=1);

namespace Loyaltte\Resource;

use Loyaltte\Loyaltte;
use Loyaltte\ValidationError;

final class Events extends AbstractResource
{
    /**
     * POST /v1/events. More than 100 events (or more than 64 KB of JSON) are split into several calls, sent one
     * after another; the answers are added together. Give each event an `id` so a resend is counted once: events
     * are not retried after a server error, because the API cannot promise a repeat is harmless.
     *
     * @param array<int, array<string, mixed>> $events
     * @return array{accepted: int, duplicates: int, rejected: array<int, mixed>, dropped_properties: array<int, mixed>}
     */
    public function send(array $events): array
    {
        $total = ['accepted' => 0, 'duplicates' => 0, 'rejected' => [], 'dropped_properties' => []];
        if ($events === []) {
            throw new ValidationError('events is empty: pass at least one event.', null, 'INVALID_ARGUMENT', ['events' => 'empty']);
        }
        foreach ($this->batches(array_values($events)) as $batch) {
            $r = $this->client->request('POST', '/v1/events', [], ['events' => $batch]);
            $total['accepted'] += (int) ($r['accepted'] ?? 0);
            $total['duplicates'] += (int) ($r['duplicates'] ?? 0);
            $total['rejected'] = array_merge($total['rejected'], (array) ($r['rejected'] ?? []));
            $total['dropped_properties'] = array_merge($total['dropped_properties'], (array) ($r['dropped_properties'] ?? []));
        }
        return $total;
    }

    /**
     * @param array<int, array<string, mixed>> $events
     * @return array<int, array<int, array<string, mixed>>>
     */
    private function batches(array $events): array
    {
        $out = [];
        foreach (array_chunk($events, Loyaltte::MAX_EVENTS_PER_BATCH) as $chunk) {
            foreach ($this->splitBySize($chunk) as $piece) {
                $out[] = $piece;
            }
        }
        return $out;
    }

    /**
     * @param array<int, array<string, mixed>> $chunk
     * @return array<int, array<int, array<string, mixed>>>
     */
    private function splitBySize(array $chunk): array
    {
        $size = strlen((string) json_encode(['events' => $chunk], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        if ($size <= Loyaltte::MAX_BODY_BYTES) {
            return [$chunk];
        }
        if (count($chunk) === 1) {
            throw new ValidationError('An event is larger than 64 KiB.', null, 'INVALID_ARGUMENT', ['events' => 'too_large']);
        }
        $half = intdiv(count($chunk), 2);
        return array_merge($this->splitBySize(array_slice($chunk, 0, $half)), $this->splitBySize(array_slice($chunk, $half)));
    }
}
