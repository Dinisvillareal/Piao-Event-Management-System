<?php

namespace App\Support;

/**
 * The chart cards of the report downloads (PDF, the printable HTML and Word).
 *
 * They mirror the cards the Reports & Analytics page prints (ReportCharts.tsx): a dial with its number inside, a donut,
 * ranked bars, an "over time" line chart with the previous period dashed, and the best / lowest event tiles.
 *
 * Every picture is a ChartCanvas, which writes SVG (PDF and print page) or a PNG (Word) without GD, Imagick or any
 * font, so the charts look the same on every server. Every label is English, like the rest of the downloads.
 *
 * build() returns rows: [['cols' => 3, 'cards' => [card, ...]], ...]. A card is
 *   title, desc, kind (gauge | donut | bars | paired | line | rank), span (columns it takes, default 1),
 *   art (a ChartCanvas or null), sub (caption), stats [[label, value, hex]], legend [[label, value, hex, share]],
 *   bars [[label, text, hex, pct]], paired [[label, text, hex, pct, over]], note, lists (rank), empty.
 */
class ReportChartCards
{
    public const COLORS = ['35a597', 'b98a22', '3987e5', 'd9654f', '9085e9'];
    public const PREVIOUS = '8d96ab';
    public const DEEP = ['35a597', '86d1c6', '1f7a70', 'b5e4dc', '5bbfb0'];
    public const NEUTRAL = 'B7C0CF';
    public const CONDITION = ['New' => '35a597', 'Good' => '3987e5', 'Fair' => 'b98a22', 'Poor' => 'd9654f', 'Lost' => '9085e9'];
    private const TRACK = 'E5E7EB';
    private const INK = '6B7280';

    // ── Pictures ─────────────────────────────────────────────────────────────────────────────────────────────────

    /** A donut with the total (and a caption) inside. $segments = [[value, hex], ...]. */
    private static function donutArt(array $segments, string $centerValue, string $centerLabel): ChartCanvas
    {
        $c = new ChartCanvas(200, 200);
        $total = array_sum(array_map(fn ($s) => max(0.0, (float) $s[0]), $segments));
        $c->ring(100, 100, 96, 54, 0, 360, self::TRACK);
        $at = 0.0;
        $last = count($segments) - 1;
        foreach (array_values($segments) as $i => [$value, $hex]) {
            $part = $total > 0 ? 360 * max(0.0, (float) $value) / $total : 0;
            // each piece runs a hair into the next one, so no thin gap shows between neighbours
            $c->ring(100, 100, 96, 54, $at, min($at + 360, $at + $part + ($i < $last ? 0.5 : 0)), $hex);
            $at += $part;
        }
        $size = ChartCanvas::fit($centerValue, 28, 88, true);
        $c->text(100, 90, $size, $centerValue, '1A1A1A', 'middle', true);
        $c->text(100, 90 + $size / 2 + 18, 10.5, ucfirst($centerLabel), self::INK);

        return $c;
    }

    /** Which little icon a stat tile gets (the same ones the on-screen tiles use), by its label. */
    public static function iconName(string $label): ?string
    {
        return match (strtolower(trim($label))) {
            'events held' => 'calendar',
            'registered residents', 'enrolled residents', 'residents who attended' => 'users',
            'attendance rate', 'money spent', 'total units', 'usable' => 'trend',
            'cost per attendee', 'events over budget' => 'star',
            'memberships' => 'award',
            'approved budget', 'money left' => 'wallet',
            'items' => 'package',
            'lost units' => 'alert',
            default => null,
        };
    }

    /** A small line icon (24 x 24). */
    public static function icon(string $name, string $hex = '2E8E82'): ?ChartCanvas
    {
        $c = new ChartCanvas(24, 24);
        $w = 2.0;
        $path = fn (array $pts, bool $close = false) => $c->line($pts, $hex, $w, null, $close);
        $circle = fn (float $cx, float $cy, float $r) => $c->line(ChartCanvas::arc($cx, $cy, $r, 0, 360, 12), $hex, $w);
        switch ($name) {
            case 'calendar':
                $path([[3, 5], [21, 5], [21, 21], [3, 21]], true);
                $path([[3, 10], [21, 10]]);
                $path([[8, 2.5], [8, 6.5]]);
                $path([[16, 2.5], [16, 6.5]]);
                break;
            case 'users':
                $circle(9, 8, 4);
                $path(ChartCanvas::arc(9, 21, 7, -90, 90, 10));
                $circle(17.5, 8.5, 3);
                $path(ChartCanvas::arc(17.5, 21, 4.5, -90, 90, 10));
                break;
            case 'trend':
                $path([[2, 17], [9, 10], [13, 14], [22, 5]]);
                $path([[16, 5], [22, 5], [22, 11]]);
                break;
            case 'star':
                $pts = [];
                for ($i = 0; $i < 10; $i++) {
                    $r = $i % 2 === 0 ? 10 : 4.4;
                    $a = deg2rad(-90 + $i * 36);
                    $pts[] = [12 + $r * cos($a), 12.8 + $r * sin($a)];
                }
                $path($pts, true);
                break;
            case 'award':
                $circle(12, 9, 6);
                $path([[8.5, 14.2], [7, 22], [12, 19], [17, 22], [15.5, 14.2]]);
                break;
            case 'wallet':
                $path([[3, 6], [21, 6], [21, 20], [3, 20]], true);
                $path([[15, 12], [21, 12], [21, 16], [15, 16]], true);
                $path([[3, 6], [17, 3]]);
                break;
            case 'package':
                $path([[12, 2], [21, 7], [21, 17], [12, 22], [3, 17], [3, 7]], true);
                $path([[3, 7], [12, 12], [21, 7]]);
                $path([[12, 12], [12, 22]]);
                break;
            case 'alert':
                $path([[12, 3], [22, 20], [2, 20]], true);
                $path([[12, 9], [12, 14]]);
                $c->circle(12, 17, 1.2, $hex);
                break;
            default:
                return null;
        }

        return $c;
    }

    /** The icon for a stat tile as an <img>-ready data URI (null when the tile has no icon). */
    public static function iconUri(string $label): ?string
    {
        $name = self::iconName($label);
        $icon = $name !== null ? self::icon($name) : null;

        return $icon?->toDataUri();
    }

    private static function compact(float $v, bool $money): string
    {
        $abs = abs($v);
        if ($abs >= 1000000) {
            $t = rtrim(rtrim(number_format($v / 1000000, 1), '0'), '.') . 'M';
        } else {
            $t = number_format($v, $v == floor($v) ? 0 : 1);
        }

        return ($money ? '₱' : '') . $t;
    }

    /**
     * "This period" (teal, filled) against "Previous period" (grey, dashed), the same way the page draws it.
     *
     * @param  array<int, string>  $labels
     * @param  array<int, float>  $cur
     * @param  array<int, float|null>|null  $prev
     */
    public static function lineArt(array $labels, array $cur, ?array $prev, bool $money, bool $integer, string $label): ?ChartCanvas
    {
        $n = count($cur);
        if ($n < 2) {
            return null;
        }
        $W = 920;
        $H = 300;
        $c = new ChartCanvas($W, $H);
        $ml = 76;
        $mr = 18;
        $mt = 40;
        $mb = 38;
        $pw = $W - $ml - $mr;
        $ph = $H - $mt - $mb;

        $all = $cur;
        foreach ($prev ?? [] as $v) {
            if ($v !== null) {
                $all[] = (float) $v;
            }
        }
        $max = max(1.0, (float) max($all));
        $raw = $max / 4;
        $pow = 10 ** floor(log10($raw));
        $f = $raw / $pow;
        $step = ($f <= 1 ? 1 : ($f <= 2 ? 2 : ($f <= 2.5 ? 2.5 : ($f <= 5 ? 5 : 10)))) * $pow;
        if ($integer) {
            $step = max(1.0, ceil($step));
        }
        $yMax = $step * 4;
        $xAt = fn (int $i) => $ml + $pw * $i / ($n - 1);
        $yAt = fn (float $v) => $mt + $ph - $ph * min(1.0, max(0.0, $v / $yMax));

        for ($i = 0; $i <= 4; $i++) {
            $y = $mt + $ph - $ph * $i / 4;
            $c->line([[$ml, $y], [$ml + $pw, $y]], self::TRACK, 1);
            $c->text($ml - 10, $y, 10, self::compact($step * $i, $money), self::INK, 'end');
        }

        $every = max(1, (int) ceil($n / 8));
        for ($i = 0; $i < $n; $i += $every) {
            $txt = (string) ($labels[$i] ?? '');
            if ($txt === '') {
                continue;
            }
            $half = ChartCanvas::textWidth($txt, 10) / 2;
            $x = max($half + 2, min($W - $half - 2, $xAt($i)));
            $c->text($x, $mt + $ph + 22, 10, $txt, self::INK);
        }

        if ($prev !== null) {
            $run = [];
            $flush = function () use (&$run, $c) {
                if (count($run) >= 2) {
                    $c->line($run, self::PREVIOUS, 2, [7, 5]);
                }
                $run = [];
            };
            foreach ($prev as $i => $v) {
                if ($v === null) {
                    $flush();

                    continue;
                }
                $run[] = [$xAt((int) $i), $yAt((float) $v)];
            }
            $flush();
        }

        $pts = [];
        foreach ($cur as $i => $v) {
            $pts[] = [$xAt((int) $i), $yAt((float) $v)];
        }
        $c->poly(array_merge($pts, [[$xAt($n - 1), $mt + $ph], [$xAt(0), $mt + $ph]]), self::COLORS[0], 0.2);
        $c->line($pts, self::COLORS[0], 3);
        if ($n <= 40) {
            foreach ($pts as [$x, $y]) {
                $c->circle($x, $y, 3.6, self::COLORS[0]);
            }
        }

        $ly = 15;
        $c->line([[$ml, $ly], [$ml + 24, $ly]], self::COLORS[0], 3);
        $thisText = $label . ' · This period';
        $c->text($ml + 32, $ly, 10, $thisText, self::INK, 'start');
        if ($prev !== null) {
            $x0 = $ml + 32 + ChartCanvas::textWidth($thisText, 10) + 28;
            $c->line([[$x0, $ly], [$x0 + 24, $ly]], self::PREVIOUS, 2, [6, 4]);
            $c->text($x0 + 32, $ly, 10, $label . ' · Previous period', self::INK, 'start');
        }

        return $c;
    }

    /** A rounded progress meter (used by the Word file; the PDF draws its meters with CSS). */
    public static function pillArt(float $pct, int $w, int $h, string $hex): ChartCanvas
    {
        $c = new ChartCanvas($w, $h);
        $c->roundRect(0, 0, $w, $h, $h / 2, 'EEF2F2');
        $pct = max(0.0, min(100.0, $pct));
        if ($pct > 0) {
            $c->roundRect(0, 0, max((float) $h, $w * $pct / 100), $h, $h / 2, $hex);
        }

        return $c;
    }

    // ── Cards ────────────────────────────────────────────────────────────────────────────────────────────────────

    /** @return array<int, array{cols: int, cards: array<int, array>}> */
    public static function build(string $type, array $data): array
    {
        return match ($type) {
            'attendance' => self::attendance($data),
            'budget' => self::budget($data),
            'membership' => self::membership($data),
            default => self::inventory($data),
        };
    }

    private static function pctText(float $pct): string
    {
        return rtrim(rtrim(number_format($pct, 1), '0'), '.') . '%';
    }

    private static function peso($n): string
    {
        return '₱' . number_format((float) $n, 2);
    }

    /** @param array<int, array{0: string, 1: float|int, 2: string}> $segments [label, value, hex] */
    private static function donut(string $title, string $desc, array $segments, string $centerLabel, ?string $valueText = null): array
    {
        $total = array_sum(array_map(fn ($seg) => (float) $seg[1], $segments));
        if ($total <= 0) {
            return ['kind' => 'donut', 'title' => $title, 'desc' => $desc, 'span' => 1, 'empty' => 'No data for the selected filters.'];
        }
        $legend = [];
        foreach ($segments as [$label, $value, $hex]) {
            $legend[] = [$label, rtrim(rtrim(number_format((float) $value, 2), '0'), '.'), $hex, round($value / $total * 100) . '%'];
        }
        $centerValue = $valueText ?? rtrim(rtrim(number_format($total, 2), '0'), '.');

        return [
            'kind' => 'donut', 'title' => $title, 'desc' => $desc, 'span' => 1,
            'art' => self::donutArt(array_map(fn ($seg) => [$seg[1], $seg[2]], $segments), $centerValue, $centerLabel),
            'legend' => $legend,
        ];
    }

    /** @param array<int, array{0: string, 1: float|int, 2?: string}> $rows [label, value, text shown at the end of the bar] */
    private static function bars(string $title, string $desc, array $rows, string $hex): array
    {
        if ($rows === []) {
            return ['kind' => 'bars', 'title' => $title, 'desc' => $desc, 'span' => 1, 'empty' => 'No data for the selected filters.'];
        }
        $max = max(1.0, (float) max(array_map(fn ($r) => (float) $r[1], $rows)));
        $out = [];
        foreach ($rows as $r) {
            [$label, $value] = $r;
            $out[] = [$label, $r[2] ?? rtrim(rtrim(number_format((float) $value, 2), '0'), '.'), $hex, (float) $value / $max * 100];
        }

        return ['kind' => 'bars', 'title' => $title, 'desc' => $desc, 'span' => 1, 'bars' => $out];
    }

    /** The "over time" card (attendance: attendees; budget: amount spent). */
    private static function trendCard(string $title, string $desc, ?array $trend, ?array $previous, string $metric, bool $money, bool $integer, string $label): array
    {
        $card = ['kind' => 'line', 'title' => $title, 'desc' => $desc, 'span' => 1];
        $points = array_values($trend['points'] ?? []);
        if (count($points) < 2) {
            $card['empty'] = 'Not enough data to draw a trend for this period.';

            return $card;
        }
        $cur = array_map(fn ($p) => (float) ($p[$metric] ?? 0), $points);
        $prevPts = array_values($previous['trend']['points'] ?? []);
        $prev = null;
        if ($prevPts !== []) {
            $prev = [];
            foreach ($points as $i => $_) {
                $prev[] = isset($prevPts[$i]) ? (float) ($prevPts[$i][$metric] ?? 0) : null;
            }
        }
        $card['art'] = self::lineArt(array_map(fn ($p) => (string) ($p['label'] ?? ''), $points), $cur, $prev, $money, $integer, $label);
        if ($prev !== null && !empty($previous['date_from']) && !empty($previous['date_to'])) {
            try {
                $a = \Carbon\Carbon::parse($previous['date_from'])->format('M j, Y');
                $b = \Carbon\Carbon::parse($previous['date_to'])->format('M j, Y');
                $card['note'] = "Dashed line: the previous period ({$a} – {$b}).";
            } catch (\Throwable $e) {
                $card['note'] = 'Dashed line: the previous period.';
            }
        }

        return $card;
    }

    private static function inventory(array $data): array
    {
        $by = collect($data['by_condition'] ?? []);
        $segments = [];
        foreach ($by as $c) {
            $segments[] = [$c['condition'], (int) $c['quantity'], self::CONDITION[$c['condition']] ?? self::PREVIOUS];
        }
        $rows = [];
        foreach (array_slice($data['by_location'] ?? [], 0, 7) as $loc) {
            $rows[] = [(string) $loc['label'], (int) $loc['units'], $loc['units'] . ' units · ' . $loc['items'] . ($loc['items'] === 1 ? ' item' : ' items')];
        }

        return [['cols' => 2, 'cards' => [
            self::donut('Items by Condition', '', $segments, 'units'),
            self::bars('Where the Items Are Kept', '', $rows, self::DEEP[0]),
        ]]];
    }

    private static function attendance(array $data): array
    {
        $in = $data['insights'] ?? [];
        $rows = [];
        $rows[] = ['cols' => 1, 'group' => 'charts', 'cards' => [self::trendCard('Attendance Over Time', '',
            $data['trend'] ?? null, $data['previous'] ?? null, 'attended', false, true, 'Attendees')]];

        // How people checked in, and when they came.
        $method = $in['check_in'] ?? ['qr' => 0, 'manual' => 0, 'unrecorded' => 0];
        $arrive = [];
        foreach (self::hourly($in['arrivals']['points'] ?? [], (int) ($in['arrivals']['step'] ?? 15)) as $p) {
            $arrive[] = [$p['label'], $p['count'], (string) $p['count']];
        }
        $rows[] = ['cols' => 2, 'group' => 'charts', 'cards' => [
            self::donut('How Residents Checked In', '', [
                ['QR code', (int) $method['qr'], self::COLORS[0]],
                ['Typed in by staff', (int) $method['manual'], self::COLORS[1]],
                ['Not recorded', (int) $method['unrecorded'], self::PREVIOUS],
            ], 'check-ins'),
            self::bars('When Residents Arrived', '', $arrive, self::DEEP[0]),
        ]];

        // Who came.
        $segments = [];
        foreach (collect($data['gender'] ?? [])->values() as $i => $g) {
            $segments[] = [(string) $g['label'], (int) $g['value'], self::DEEP[$i % count(self::DEEP)]];
        }
        $share = fn (array $list) => array_map(fn ($r) => [$r['label'], $r['rate'], $r['rate'] . '% (' . $r['attended'] . ' of ' . $r['eligible'] . ')'], array_slice($list, 0, 8));
        $rows[] = ['cols' => 3, 'group' => 'who', 'cards' => [
            self::donut('Attendance by Gender', '', $segments, 'attendees'),
            self::bars('Turnout by Purok', '', $share($in['by_purok'] ?? []), self::DEEP[0]),
            self::bars('Turnout by Group', '', $share($in['by_sector'] ?? []), self::COLORS[1]),
        ]];

        return $rows;
    }

    /** Arrival times as at most 14 bars: the 15-minute steps are joined into hours when there are more. */
    private static function hourly(array $points, int $step): array
    {
        $points = array_values(array_filter($points, fn ($p) => (int) ($p['count'] ?? 0) > 0));
        if (count($points) <= 14) {
            return $points;
        }
        $hours = [];
        foreach ($points as $p) {
            $label = \Carbon\Carbon::parse($p['label'])->format('g A');
            $hours[$label] = ($hours[$label] ?? 0) + (int) $p['count'];
        }

        return array_map(fn ($label, $count) => ['label' => $label, 'count' => $count], array_keys($hours), array_values($hours));
    }

    private static function budget(array $data): array
    {
        $counts = $data['status_counts'] ?? ['within' => 0, 'near' => 0, 'over' => 0];

        // What each event cost per resident who attended, the most expensive first.
        $cost = collect($data['per_event'] ?? [])->concat($data['unbudgeted'] ?? [])
            ->filter(fn ($e) => ($e['cost_per_attendee'] ?? null) !== null)
            ->sortByDesc('cost_per_attendee')->take(8)
            ->map(fn ($e) => [(string) $e['name'], (float) $e['cost_per_attendee'], self::peso($e['cost_per_attendee']) . ' (' . $e['attended'] . ' attended)'])
            ->values()->all();

        return [
            ['cols' => 1, 'cards' => [self::trendCard('Spending Over Time', '', $data['trend'] ?? null, $data['previous'] ?? null, 'amount', true, false, 'Amount spent')]],
            ['cols' => 2, 'cards' => [
                self::donut('Budget Status', '', [
                    ['Within budget', (int) ($counts['within'] ?? 0), self::COLORS[0]],
                    ['Close to limit', (int) ($counts['near'] ?? 0), self::COLORS[1]],
                    ['Over budget', (int) ($counts['over'] ?? 0), self::COLORS[3]],
                ], 'events'),
                self::bars('Cost per Person Who Attended', '', $cost, self::COLORS[1]),
            ]],
        ];
    }

    private static function membership(array $data): array
    {
        $list = collect($data['per_membership'] ?? [])->sortByDesc('member_count')->values();
        if ($list->isEmpty()) {
            return [];
        }
        $segments = [];
        foreach ($list->take(5) as $i => $m) {
            $segments[] = [(string) $m['name'], (int) $m['member_count'], self::DEEP[$i % count(self::DEEP)]];
        }
        $rest = (int) $list->slice(5)->sum('member_count');
        if ($rest > 0) {
            $segments[] = ['Others', $rest, self::NEUTRAL];
        }

        return [['cols' => 2, 'cards' => [self::donut('Who Is Enrolled', '', $segments, 'members')]]];
    }
}
