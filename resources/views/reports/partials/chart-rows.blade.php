{{-- The dial / donut / line / ranking / bar cards, like the ones on the printed Reports & Analytics page. Needs $rows (ReportChartCards::build). --}}
{{-- Pictures are SVG data URIs drawn by App\Support\ChartCanvas: no GD or other PHP extension is needed. --}}
@foreach($rows as $row)
  @php $cols = max(1, (int) $row['cols']); @endphp
  <table class="row-2col"><tr>
    @foreach($row['cards'] as $card)
      <td class="row-2col-cell" style="width:{{ round(100 / $cols * ($card['span'] ?? 1), 2) }}%;">
        <div class="card" style="margin-top:0;">
          <h3>{{ $card['title'] }}</h3>
          @if(!empty($card['desc']))<p class="desc">{{ $card['desc'] }}</p>@endif
          @if(!empty($card['empty']))
            <p class="empty">{{ $card['empty'] }}</p>
          @elseif($card['kind'] === 'gauge')
            <div style="text-align:center;">
              @if(!empty($card['art']))<img src="{{ $card['art']->toDataUri() }}" style="width:124px; height:96px;" alt="">@endif
              <div class="chart-sub">{{ $card['sub'] }}</div>
            </div>
            <table style="width:100%; border-collapse:collapse; margin-top:8px;"><tr>
              @foreach($card['stats'] as $i => $st)
                <td style="width:50%; text-align:center; vertical-align:top; padding:2px 4px; @if($i === 0) border-right:1px solid #e5e7eb; @endif">
                  <div style="font-size:13px; font-weight:bold; color:#{{ $st[2] }};">{{ $st[1] }}</div>
                  <div class="chart-sub">{{ $st[0] }}</div>
                </td>
              @endforeach
            </tr></table>
          @elseif($card['kind'] === 'donut')
            <div style="text-align:center;">
              @if(!empty($card['art']))<img src="{{ $card['art']->toDataUri() }}" style="width:124px; height:124px;" alt="">@endif
            </div>
            <table style="width:100%; border-collapse:collapse; margin-top:8px;">
              @foreach($card['legend'] as $lg)
                <tr>
                  <td style="font-size:8.5px; padding:2px 0; color:#333;"><span style="display:inline-block; width:7px; height:7px; border-radius:4px; background:#{{ $lg[2] }};"></span>&nbsp;{{ \Illuminate\Support\Str::limit($lg[0], 26) }}</td>
                  <td style="font-size:8.5px; padding:2px 0; text-align:right; font-weight:bold; color:#1a1a1a;">{{ $lg[1] }}</td>
                  <td style="font-size:8px; padding:2px 0 2px 6px; text-align:right; color:#8a8f8f; width:34px;">{{ $lg[3] }}</td>
                </tr>
              @endforeach
            </table>
          @elseif($card['kind'] === 'line')
            @if(!empty($card['art']))<div style="text-align:center;"><img src="{{ $card['art']->toDataUri() }}" style="width:640px; height:209px;" alt=""></div>@endif
            @if(!empty($card['note']))<div class="chart-sub" style="margin-top:3px; font-style:italic;">{{ $card['note'] }}</div>@endif
          @elseif($card['kind'] === 'rank')
            @foreach($card['lists'] as $list)
              <div style="font-size:8px; font-weight:bold; letter-spacing:0.6px; text-transform:uppercase; color:#6b7280; margin:7px 0 2px;">{{ $list['label'] }}</div>
              @foreach(array_chunk($list['items'], 2) as $pair)
                <table style="width:100%; border-collapse:separate; border-spacing:4px 3px; table-layout:fixed;"><tr>
                  @foreach($pair as $it)
                    <td style="width:50%; border:1px solid #d9dee5; border-radius:8px; padding:4px 6px; vertical-align:middle;">
                      <table style="width:100%; border-collapse:collapse;"><tr>
                        <td style="width:44px; vertical-align:middle;"><img src="{{ $it['art']->toDataUri() }}" style="width:40px; height:40px;" alt=""></td>
                        <td style="vertical-align:middle; padding-left:5px;">
                          <div style="font-size:8.5px; font-weight:bold; color:#1f2937;">{{ \Illuminate\Support\Str::limit($it['name'], 28) }}</div>
                          <div style="font-size:7.5px; color:#6b7280;">{{ $it['sub'] }}</div>
                          <div style="font-size:7px; color:#8a8f8f;">{{ $it['date'] }}</div>
                        </td>
                        <td style="width:22px; vertical-align:top; text-align:right; font-size:7.5px; font-weight:bold; color:#6b7280;">#{{ $it['rank'] }}</td>
                      </tr></table>
                    </td>
                  @endforeach
                  @if(count($pair) === 1)<td style="width:50%;"></td>@endif
                </tr></table>
              @endforeach
            @endforeach
          @elseif($card['kind'] === 'bars')
            @foreach($card['bars'] as $b)
              <table style="width:100%; border-collapse:collapse; margin-top:6px;"><tr>
                <td style="font-size:8.5px; color:#333;">{{ \Illuminate\Support\Str::limit($b[0], 30) }}</td>
                <td style="font-size:8.5px; text-align:right; font-weight:bold; color:#1a1a1a;">{{ $b[1] }}</td>
              </tr></table>
              <div style="height:5px; background:#eef2f2; border-radius:3px; margin-top:2px;"><div style="height:5px; width:{{ max(2, round($b[3])) }}%; background:#{{ $b[2] }}; border-radius:3px;"></div></div>
            @endforeach
          @elseif($card['kind'] === 'paired')
            @foreach($card['paired'] as $b)
              <table style="width:100%; border-collapse:collapse; margin-top:6px;"><tr>
                <td style="font-size:8.5px; color:#333;">{{ \Illuminate\Support\Str::limit($b[0], 40) }}</td>
                <td style="font-size:8px; text-align:right; color:{{ $b[4] ? '#d9654f' : '#667777' }};">{{ $b[1] }}</td>
              </tr></table>
              <div style="height:6px; background:#e5e7eb; border-radius:3px; margin-top:2px;"><div style="height:6px; width:{{ max(1, round($b[3])) }}%; background:#{{ $b[2] }}; border-radius:3px;"></div></div>
            @endforeach
          @endif
        </div>
      </td>
    @endforeach
  </tr></table>
@endforeach
