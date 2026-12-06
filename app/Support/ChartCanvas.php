<?php

namespace App\Support;

/**
 * A tiny vector canvas for the report charts. It needs no PHP image extension (no GD, no Imagick) and no fonts:
 * shapes are recorded once and written out either as SVG (the PDF and the printable page) or as a PNG that a small
 * software rasteriser draws (the Word file). Text is drawn from built-in letter outlines (the Inter typeface, see ChartFont), so a
 * number sits inside a ring the same way on every server.
 *
 * Coordinates are in "logical pixels" with the origin top-left. Angles are degrees, 0 = 12 o'clock, clockwise.
 */
final class ChartCanvas
{
    /** @var array<int, array<string, mixed>> */
    private array $ops = [];

    public function __construct(public readonly float $w, public readonly float $h)
    {
    }

    // ── Drawing ──────────────────────────────────────────────────────────────────────────────────────────────────

    /** @param array<int, array{0: float, 1: float}> $pts */
    public function poly(array $pts, string $fill, float $alpha = 1.0): self
    {
        if (count($pts) >= 3) {
            $this->ops[] = ['t' => 'poly', 'pts' => $pts, 'fill' => self::hex($fill), 'a' => $alpha];
        }

        return $this;
    }

    /**
     * A stroked path with round ends. $dash = [on, off] in logical pixels.
     *
     * @param  array<int, array{0: float, 1: float}>  $pts
     * @param  array{0: float, 1: float}|null  $dash
     */
    public function line(array $pts, string $stroke, float $width, ?array $dash = null, bool $close = false, bool $butt = false): self
    {
        if (count($pts) >= 2) {
            if ($close) {
                $pts[] = $pts[0];
            }
            $this->ops[] = ['t' => 'line', 'pts' => $pts, 'stroke' => self::hex($stroke), 'w' => $width, 'dash' => $dash, 'butt' => $butt, 'closed' => $close];
        }

        return $this;
    }

    public function circle(float $cx, float $cy, float $r, string $fill): self
    {
        $this->ops[] = ['t' => 'circle', 'c' => [$cx, $cy], 'r' => $r, 'fill' => self::hex($fill)];

        return $this;
    }

    /**
     * A ring segment between two radii, drawn as one thick arc with flat ends (so no hairline seams show where
     * pieces meet). A sweep of 360 degrees closes into a full circle.
     */
    public function ring(float $cx, float $cy, float $rOut, float $rIn, float $a0, float $a1, string $fill): self
    {
        if ($a1 - $a0 <= 0.05) {
            return $this;
        }
        $mid = ($rOut + $rIn) / 2;
        $full = $a1 - $a0 >= 359.9;
        $pts = self::arc($cx, $cy, $mid, $a0, $full ? $a0 + 360 : $a1, 2.0);
        if ($full) {
            array_pop($pts);
        }

        return $this->line($pts, $fill, $rOut - $rIn, null, $full, true);
    }

    /** A rounded rectangle (all four corners). */
    public function roundRect(float $x, float $y, float $w, float $h, float $r, string $fill, float $alpha = 1.0): self
    {
        $r = max(0.0, min($r, $w / 2, $h / 2));
        $pts = [];
        foreach ([[$x + $w - $r, $y + $r, 0], [$x + $w - $r, $y + $h - $r, 90], [$x + $r, $y + $h - $r, 180], [$x + $r, $y + $r, 270]] as [$cx, $cy, $a]) {
            foreach (self::arc($cx, $cy, $r, $a, $a + 90, 15) as $p) {
                $pts[] = $p;
            }
        }

        return $this->poly($pts, $fill, $alpha);
    }

    /** A bar with rounded top corners only. */
    public function roundTopBar(float $x, float $y, float $w, float $h, float $r, string $fill): self
    {
        $r = max(0.0, min($r, $w / 2, $h));
        $pts = [[$x, $y + $h], [$x, $y + $r]];
        foreach (self::arc($x + $r, $y + $r, $r, 270, 360, 15) as $p) {
            $pts[] = $p;
        }
        foreach (self::arc($x + $w - $r, $y + $r, $r, 0, 90, 15) as $p) {
            $pts[] = $p;
        }
        $pts[] = [$x + $w, $y + $h];

        return $this->poly($pts, $fill);
    }

    /**
     * Text. $y is the vertical middle of the capital letters; $size is the capital height in logical pixels.
     * $bold uses the semi-bold figures (digits, %, peso sign...); anything it lacks is drawn in the regular weight.
     */
    public function text(float $x, float $y, float $size, string $str, string $color, string $anchor = 'middle', bool $bold = false): self
    {
        $width = self::textWidth($str, $size, $bold);
        $pen = $anchor === 'end' ? $x - $width : ($anchor === 'start' ? $x : $x - $width / 2);
        $base = $y + $size / 2;
        $k = $size / ChartFont::CAP_REGULAR;
        $contours = [];
        foreach (mb_str_split($str) as $ch) {
            [$adv, $cs] = self::glyph($ch, $bold);
            foreach ($cs as $flat) {
                $pts = [];
                for ($i = 0; $i + 1 < count($flat); $i += 2) {
                    $pts[] = [$pen + $flat[$i] * $k, $base - $flat[$i + 1] * $k];
                }
                $contours[] = $pts;
            }
            $pen += $adv * $k;
        }
        if ($contours) {
            $this->ops[] = ['t' => 'path', 'contours' => $contours, 'fill' => self::hex($color)];
        }

        return $this;
    }

    /** @return array{0: float, 1: array} advance and contours of one letter (a space for anything unknown) */
    private static function glyph(string $ch, bool $bold): array
    {
        $g = ($bold ? (ChartFont::BOLD[$ch] ?? null) : null) ?? ChartFont::REGULAR[$ch] ?? ChartFont::REGULAR[' '] ?? [260, []];

        return [(float) $g[0], $g[1]];
    }

    public static function textWidth(string $str, float $size, bool $bold = false): float
    {
        $w = 0.0;
        foreach (mb_str_split($str) as $ch) {
            $w += self::glyph($ch, $bold)[0];
        }

        return $w * $size / ChartFont::CAP_REGULAR;
    }

    /** The largest size (up to $size) at which $str fits in $maxW. */
    public static function fit(string $str, float $size, float $maxW, bool $bold = false): float
    {
        $w = self::textWidth($str, $size, $bold);

        return $w > $maxW && $w > 0 ? max(4.0, $size * $maxW / $w) : $size;
    }

    /** @return array<int, array{0: float, 1: float}> */
    public static function arc(float $cx, float $cy, float $r, float $a0, float $a1, float $step = 2.0): array
    {
        $pts = [];
        $n = max(2, (int) ceil(abs($a1 - $a0) / $step));
        for ($i = 0; $i <= $n; $i++) {
            $a = deg2rad($a0 + ($a1 - $a0) * $i / $n);
            $pts[] = [$cx + $r * sin($a), $cy - $r * cos($a)];
        }

        return $pts;
    }

    private static function hex(string $h): string
    {
        $h = strtoupper(ltrim($h, '#'));

        return strlen($h) === 6 ? $h : '000000';
    }

    // ── SVG ──────────────────────────────────────────────────────────────────────────────────────────────────────

    public function toSvg(): string
    {
        $f = fn (float $n) => rtrim(rtrim(number_format($n, 2, '.', ''), '0'), '.') ?: '0';
        $pt = fn (array $pts) => implode(' ', array_map(fn ($p) => $f($p[0]) . ',' . $f($p[1]), $pts));
        $out = '<svg xmlns="http://www.w3.org/2000/svg" width="' . $f($this->w) . '" height="' . $f($this->h) . '" viewBox="0 0 ' . $f($this->w) . ' ' . $f($this->h) . '">';
        foreach ($this->ops as $op) {
            switch ($op['t']) {
                case 'poly':
                    $out .= '<polygon points="' . $pt($op['pts']) . '" fill="#' . $op['fill'] . '"' . ($op['a'] < 1 ? ' fill-opacity="' . $f($op['a']) . '"' : '') . '/>';
                    break;
                case 'circle':
                    $out .= '<circle cx="' . $f($op['c'][0]) . '" cy="' . $f($op['c'][1]) . '" r="' . $f($op['r']) . '" fill="#' . $op['fill'] . '"/>';
                    break;
                case 'path':
                    $d = '';
                    foreach ($op['contours'] as $c) {
                        $d .= 'M' . implode('L', array_map(fn ($p) => $f($p[0]) . ' ' . $f($p[1]), $c)) . 'Z';
                    }
                    $out .= '<path d="' . $d . '" fill="#' . $op['fill'] . '"/>';
                    break;
                case 'line':
                    $out .= '<polyline points="' . $pt($op['pts']) . '" fill="none" stroke="#' . $op['stroke'] . '" stroke-width="' . $f($op['w']) . '" stroke-linecap="' . ($op['butt'] ? 'butt' : 'round') . '" stroke-linejoin="round"'
                        . ($op['dash'] ? ' stroke-dasharray="' . $f($op['dash'][0]) . ' ' . $f($op['dash'][1]) . '"' : '') . '/>';
                    break;
            }
        }

        return $out . '</svg>';
    }

    public function toDataUri(): string
    {
        return 'data:image/svg+xml;base64,' . base64_encode($this->toSvg());
    }

    // ── PNG (software rasteriser; needs only zlib, which PHP ships with) ─────────────────────────────────────────

    public function toPng(float $scale = 1.0): string
    {
        $W = max(1, (int) round($this->w * $scale));
        $H = max(1, (int) round($this->h * $scale));
        $px = array_fill(0, $W * $H * 3, 255);

        foreach ($this->ops as $op) {
            switch ($op['t']) {
                case 'poly':
                    self::fill($px, $W, $H, self::scalePts($op['pts'], $scale), $op['fill'], $op['a']);
                    break;
                case 'circle':
                    self::fill($px, $W, $H, self::circlePts($op['c'][0] * $scale, $op['c'][1] * $scale, $op['r'] * $scale), $op['fill'], 1.0);
                    break;
                case 'path':
                    self::fillContours($px, $W, $H, array_map(fn ($c) => self::scalePts($c, $scale), $op['contours']), $op['fill'], 1.0);
                    break;
                case 'line':
                    $pts = self::scalePts($op['pts'], $scale);
                    $w = max(1.0, $op['w'] * $scale);
                    $dash = $op['dash'] ? [$op['dash'][0] * $scale, $op['dash'][1] * $scale] : null;
                    if ($op['butt'] && ! $dash) {
                        // flat-ended band: one outline (left edge out, right edge back), so there are no seams
                        self::fillContours($px, $W, $H, self::band($pts, $w, (bool) $op['closed']), $op['stroke'], 1.0);
                        break;
                    }
                    foreach (self::segments($pts, $dash) as [$a, $b]) {
                        self::stroke($px, $W, $H, $a, $b, $w, $op['stroke'], ! $op['butt']);
                    }
                    break;
            }
        }

        return self::encodePng($px, $W, $H);
    }

    /** @return array<int, array{0: float, 1: float}> */
    private static function scalePts(array $pts, float $s): array
    {
        return array_map(fn ($p) => [$p[0] * $s, $p[1] * $s], $pts);
    }

    /** @return array<int, array{0: float, 1: float}> */
    private static function circlePts(float $cx, float $cy, float $r): array
    {
        $n = max(10, (int) ceil($r * 3));
        $pts = [];
        for ($i = 0; $i < $n; $i++) {
            $a = 2 * M_PI * $i / $n;
            $pts[] = [$cx + $r * cos($a), $cy + $r * sin($a)];
        }

        return $pts;
    }

    /** Split a path into drawable pieces, cutting it into dashes when asked. */
    private static function segments(array $pts, ?array $dash): array
    {
        $out = [];
        $on = true;
        $left = $dash[0] ?? 0.0;
        for ($i = 0; $i < count($pts) - 1; $i++) {
            [$x1, $y1] = $pts[$i];
            [$x2, $y2] = $pts[$i + 1];
            $len = hypot($x2 - $x1, $y2 - $y1);
            if ($len <= 0) {
                continue;
            }
            if ($dash === null) {
                $out[] = [[$x1, $y1], [$x2, $y2]];

                continue;
            }
            $t = 0.0;
            while ($t < $len) {
                $step = min($left, $len - $t);
                if ($on && $step > 0) {
                    $out[] = [[$x1 + ($x2 - $x1) * $t / $len, $y1 + ($y2 - $y1) * $t / $len], [$x1 + ($x2 - $x1) * ($t + $step) / $len, $y1 + ($y2 - $y1) * ($t + $step) / $len]];
                }
                $t += $step;
                $left -= $step;
                if ($left <= 1e-6) {
                    $on = !$on;
                    $left = $on ? $dash[0] : $dash[1];
                }
            }
        }

        return $out;
    }

    /**
     * The outline of a thick polyline with flat ends, as contours for an even-odd fill.
     * A closed line gives two contours (outer + inner), which leaves the hole in the middle.
     *
     * @return array<int, array<int, array{0: float, 1: float}>>
     */
    private static function band(array $pts, float $w, bool $closed): array
    {
        $n = count($pts);
        $h = $w / 2;
        $left = [];
        $right = [];
        for ($i = 0; $i < $n; $i++) {
            $prev = $closed ? $pts[($i - 1 + $n) % $n] : $pts[max(0, $i - 1)];
            $next = $closed ? $pts[($i + 1) % $n] : $pts[min($n - 1, $i + 1)];
            $dx = $next[0] - $prev[0];
            $dy = $next[1] - $prev[1];
            $len = hypot($dx, $dy) ?: 1.0;
            $nx = -$dy / $len * $h;
            $ny = $dx / $len * $h;
            $left[] = [$pts[$i][0] + $nx, $pts[$i][1] + $ny];
            $right[] = [$pts[$i][0] - $nx, $pts[$i][1] - $ny];
        }

        return $closed ? [$left, $right] : [array_merge($left, array_reverse($right))];
    }

    private static function stroke(array &$px, int $W, int $H, array $a, array $b, float $w, string $hex, bool $caps = true): void
    {
        [$x1, $y1] = $a;
        [$x2, $y2] = $b;
        $len = hypot($x2 - $x1, $y2 - $y1);
        if ($len > 1e-6) {
            $nx = -($y2 - $y1) / $len * $w / 2;
            $ny = ($x2 - $x1) / $len * $w / 2;
            self::fill($px, $W, $H, [[$x1 + $nx, $y1 + $ny], [$x2 + $nx, $y2 + $ny], [$x2 - $nx, $y2 - $ny], [$x1 - $nx, $y1 - $ny]], $hex, 1.0);
        }
        if ($caps) {
            self::fill($px, $W, $H, self::circlePts($x1, $y1, $w / 2), $hex, 1.0);
            self::fill($px, $W, $H, self::circlePts($x2, $y2, $w / 2), $hex, 1.0);
        }
    }

    /** Anti-aliased polygon fill: 4 sub-scanlines per pixel row, exact horizontal coverage. */
    private static function fill(array &$px, int $W, int $H, array $pts, string $hex, float $alpha): void
    {
        self::fillContours($px, $W, $H, [$pts], $hex, $alpha);
    }

    /** Several contours filled together (even-odd), so letters keep their holes. */
    private static function fillContours(array &$px, int $W, int $H, array $contours, string $hex, float $alpha): void
    {
        $edges = [];
        $minY = INF;
        $maxY = -INF;
        foreach ($contours as $pts) {
            $n = count($pts);
            for ($i = 0; $i < $n; $i++) {
                [$x1, $y1] = $pts[$i];
                [$x2, $y2] = $pts[($i + 1) % $n];
                $minY = min($minY, $y1);
                $maxY = max($maxY, $y1);
                if ($y1 == $y2) {
                    continue;
                }
                if ($y1 > $y2) {
                    [$x1, $y1, $x2, $y2] = [$x2, $y2, $x1, $y1];
                }
                $edges[] = [$x1, $y1, $y2, ($x2 - $x1) / ($y2 - $y1)];
            }
        }
        if ($edges === []) {
            return;
        }
        $rgb = [hexdec(substr($hex, 0, 2)), hexdec(substr($hex, 2, 2)), hexdec(substr($hex, 4, 2))];
        $ss = 4;
        $y0 = max(0, (int) floor($minY));
        $y1 = min($H - 1, (int) ceil($maxY));
        for ($y = $y0; $y <= $y1; $y++) {
            $cov = [];
            for ($s = 0; $s < $ss; $s++) {
                $sy = $y + ($s + 0.5) / $ss;
                $xs = [];
                foreach ($edges as [$ex, $ey1, $ey2, $slope]) {
                    if ($ey1 <= $sy && $sy < $ey2) {
                        $xs[] = $ex + ($sy - $ey1) * $slope;
                    }
                }
                sort($xs);
                for ($k = 0; $k + 1 < count($xs); $k += 2) {
                    $xa = max(0.0, $xs[$k]);
                    $xb = min((float) $W, $xs[$k + 1]);
                    if ($xb <= $xa) {
                        continue;
                    }
                    $ia = (int) floor($xa);
                    $ib = min($W - 1, (int) floor($xb));
                    if ($ia === $ib) {
                        $cov[$ia] = ($cov[$ia] ?? 0.0) + ($xb - $xa) / $ss;

                        continue;
                    }
                    $cov[$ia] = ($cov[$ia] ?? 0.0) + ($ia + 1 - $xa) / $ss;
                    for ($x = $ia + 1; $x < $ib; $x++) {
                        $cov[$x] = ($cov[$x] ?? 0.0) + 1 / $ss;
                    }
                    $cov[$ib] = ($cov[$ib] ?? 0.0) + ($xb - $ib) / $ss;
                }
            }
            foreach ($cov as $x => $c) {
                $a = min(1.0, $c) * $alpha;
                $i = ($y * $W + $x) * 3;
                $px[$i] = (int) round($px[$i] * (1 - $a) + $rgb[0] * $a);
                $px[$i + 1] = (int) round($px[$i + 1] * (1 - $a) + $rgb[1] * $a);
                $px[$i + 2] = (int) round($px[$i + 2] * (1 - $a) + $rgb[2] * $a);
            }
        }
    }

    private static function encodePng(array $px, int $W, int $H): string
    {
        $raw = '';
        for ($y = 0; $y < $H; $y++) {
            $raw .= "\0" . pack('C*', ...array_slice($px, $y * $W * 3, $W * 3));
        }
        $chunk = fn (string $type, string $data) => pack('N', strlen($data)) . $type . $data . pack('N', crc32($type . $data) & 0xFFFFFFFF);

        return "\x89PNG\r\n\x1a\n"
            . $chunk('IHDR', pack('NNCCCCC', $W, $H, 8, 2, 0, 0, 0))
            . $chunk('IDAT', gzcompress($raw, 6))
            . $chunk('IEND', '');
    }
}
