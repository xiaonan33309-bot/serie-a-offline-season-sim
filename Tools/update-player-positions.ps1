$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$league = Get-Content -LiteralPath (Join-Path $root 'Touchline/Resources/season.json') -Raw -Encoding utf8 | ConvertFrom-Json
$players = @($league.players.qid | Where-Object { $_ -match '^Q[1-9][0-9]*$' } | Sort-Object -Unique)
$positions = @{}
$names = @{
    Q201330=@('Goalkeeper','门将','ゴールキーパー')
    Q336286=@('Defender','后卫','ディフェンダー')
    Q193592=@('Midfielder','中场','ミッドフィールダー')
    Q280658=@('Forward','前锋','フォワード')
    Q268258=@('Centre-back','中后卫','センターバック','CB')
    Q90173132=@('Full-back','边后卫','サイドバック','FB')
    Q18691898=@('Defensive midfielder','防守型中场','守備的ミッドフィールダー','DM')
    Q6008848=@('Central midfielder','中前卫','セントラルミッドフィールダー','CM')
    Q90326494=@('Attacking midfielder','前腰','攻撃的ミッドフィールダー','AM')
    Q16501245=@('Wide midfielder','边前卫','サイドハーフ','WM')
    Q11681748=@('Winger','边锋','ウイング','W')
    Q114358158=@('Left winger','左边锋','左ウイング','LW')
    Q9731197=@('Centre-forward','中锋','センターフォワード','CF')
    Q1201458=@('Playmaker','组织者','プレーメーカー')
    Q6037916=@('Inside forward','内锋','インサイドフォワード')
    Q8025128=@('Wing half','边前卫（传统位置）','ウイングハーフ（旧来のポジション）')
}
$positionValues = ($names.Keys | ForEach-Object { 'wd:' + $_ }) -join ' '
for ($i = 0; $i -lt $players.Count; $i += 75) {
    $batch = $players[$i..([Math]::Min($i + 74, $players.Count - 1))]
    $values = ($batch | ForEach-Object { 'wd:' + $_ }) -join ' '
    $query = @"
SELECT DISTINCT ?person ?position WHERE {
  VALUES ?person { $values }
  VALUES ?position { $positionValues }
  ?person p:P413 ?claim . ?claim a wikibase:BestRank ; ps:P413 ?position .
  FILTER NOT EXISTS { ?claim pq:P582 ?end . FILTER(?end <= NOW()) }
  FILTER NOT EXISTS { ?claim pq:P580 ?start . FILTER(?start > NOW()) }
}
"@
    $uri = 'https://query.wikidata.org/sparql?format=json&query=' + [uri]::EscapeDataString($query)
    $response = Invoke-WebRequest -Uri $uri -UserAgent 'TouchlineGame/0.1 (Serie A position evidence)' -TimeoutSec 45
    $content = if ($response.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($response.Content) } else { $response.Content }
    $rows = ($content | ConvertFrom-Json).results.bindings
    foreach ($row in $rows) {
        $person = $row.person.value.Split('/')[-1]
        $id = $row.position.value.Split('/')[-1]
        if ($person -notin $batch -or !$names.ContainsKey($id)) { continue }
        if (!$positions.ContainsKey($person)) { $positions[$person] = @() }
        $positions[$person] += $id
    }
}
if ($positions.Count -eq 0) { throw 'No current roster position statements returned' }
$catalog = [ordered]@{}
$byPlayer = [ordered]@{}
foreach ($key in ($names.Keys | Sort-Object)) {
    $v=$names[$key]
    $entry=[ordered]@{ id=$key; en=$v[0]; zh=$v[1]; ja=$v[2] }
    if ($v.Length -gt 3) { $entry.slot=$v[3] }
    $catalog[$key]=$entry
}
foreach ($key in ($positions.Keys | Sort-Object)) { $byPlayer[$key]=@($positions[$key] | Sort-Object -Unique) }
$result = [ordered]@{ source='https://www.wikidata.org/wiki/Property:P413'; retrievedUTC=[DateTime]::UtcNow.ToString('yyyy-MM-dd'); catalog=$catalog; byPlayer=$byPlayer }
$path = Join-Path $root 'Touchline/Resources/player-positions.json'
[IO.File]::WriteAllText($path,($result | ConvertTo-Json -Depth 5 -Compress),[Text.UTF8Encoding]::new($false))
Write-Output "$($byPlayer.Count) players, $($catalog.Count) positions"
