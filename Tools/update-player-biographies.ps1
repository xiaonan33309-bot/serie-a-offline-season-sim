#requires -Version 7.2
# Refresh the bundled CC0 facts by exact Wikidata QID. No name matching.
$ErrorActionPreference = 'Stop'
$resources = Join-Path (Split-Path $PSScriptRoot -Parent) 'Touchline/Resources'
$roster = Get-Content (Join-Path $resources 'season.json') -Raw | ConvertFrom-Json
$players = @($roster.players.qid | Where-Object { $_ -match '^Q[1-9]\d*$' } | Sort-Object -Unique)
$headers = @{ 'User-Agent' = 'SerieAOfflineSeasonSim/0.1 (https://github.com/xiaonan33309-bot/serie-a-offline-season-sim)' }
$facts = @{}
$names = [ordered]@{}
$foot = @{ Q2183543='left'; Q1843233='right'; Q136817382='both' }
for ($i=0; $i -lt $players.Count; $i+=85) {
    $batch = $players[$i..([Math]::Min($i+84,$players.Count-1))]
    $ids = ($batch | ForEach-Object { "wd:$_" }) -join ' '
    $query = @"
SELECT DISTINCT ?person ?field ?value ?unit WHERE {
  VALUES ?person { $ids }
  { VALUES (?property ?field) { (wdt:P19 "birthplace") (wdt:P27 "citizenships")
      (wdt:P1532 "sportCountries") (wdt:P8006 "foot") }
    ?person ?property ?value .
  } UNION {
    ?person p:P2048 ?claim . ?claim a wikibase:BestRank ; psv:P2048 ?quantity .
    ?quantity wikibase:quantityAmount ?value ; wikibase:quantityUnit ?unit .
    BIND("heightCm" AS ?field)
  }
}
"@
    $uri = 'https://query.wikidata.org/sparql?format=json&query='+[uri]::EscapeDataString($query)
    $rows = (Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 55 -MaximumRetryCount 2).results.bindings
    foreach ($row in $rows) {
        $person = $row.person.value.Split('/')[-1]
        if ($person -notin $batch) { throw 'Unexpected roster QID' }
        $key = $row.field.value
        $value = $row.value.value.Split('/')[-1]
        if ($key -eq 'heightCm') {
            $amount = [double]::Parse($value,[cultureinfo]::InvariantCulture)
            switch ($row.unit.value.Split('/')[-1]) {
                Q11573 { $amount *= 100 }   # metres
                Q174728 { }                 # centimetres
                default { $amount = 0 }
            }
            if ($amount -lt 140 -or $amount -gt 230) { continue }
            $value = [int][math]::Round($amount)
        } elseif ($key -eq 'foot') {
            if (!$foot.ContainsKey($value)) { continue }
            $value = $foot[$value]
        } elseif ($value -notmatch '^Q[1-9]\d*$') { continue }
        if (!$facts.ContainsKey($person)) { $facts[$person]=@{} }
        $facts[$person][$key] += @($value)
    }
}
$entries = [ordered]@{}
$entities = [System.Collections.Generic.SortedSet[string]]::new()
foreach ($id in $players) {
    if (!$facts.ContainsKey($id)) { continue }
    $entry = [ordered]@{}
    foreach ($key in @('heightCm','foot','birthplace','citizenships','sportCountries')) {
        $values = @($facts[$id][$key] | Where-Object { $null -ne $_ } | Sort-Object -Unique)
        if (!$values.Count) { continue }
        if ($key -in @('citizenships','sportCountries')) { $entry[$key]=$values }
        elseif ($values.Count -eq 1) { $entry[$key]=$values[0] }
        else { continue } # No arbitrary choice between conflicting best-ranked single values.
        if ($key -in @('birthplace','citizenships','sportCountries')) {
            foreach ($item in $values) { [void]$entities.Add($item) }
        }
    }
    if ($entry.Count) { $entries[$id]=$entry }
}
$entities = @($entities)
# A single independently checked club fact fills the gap in the reported goalkeeper's record.
# Keep the citation with the field so an official club fact is never credited to Wikidata.
if ($entries.Contains('Q4201935') -and !$entries.Q4201935.foot) {
    $entries.Q4201935.foot = 'right'
    $entries.Q4201935.footSource = 'https://www.acmilan.com/it/squadre/prima-squadra-maschile/giocatori/pietro-terracciano'
}
for ($i=0; $i -lt $entities.Count; $i+=45) {
    $batch = $entities[$i..([Math]::Min($i+44,$entities.Count-1))]
    $uri = 'https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en%7Cmul%7Czh-hans%7Czh%7Cja&ids='+($batch -join '%7C')
    $result = Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 45 -MaximumRetryCount 2
    foreach ($id in $batch) {
        $labels = $result.entities.$id.labels
        $en = $labels.en.value ?? $labels.mul.value
        if (!$en) { continue }
        $name = [ordered]@{ name=$en; qid=$id }
        $zh = $labels.'zh-hans'.value ?? $labels.zh.value
        if ($zh) { $name.zh=$zh }
        if ($labels.ja.value) { $name.ja=$labels.ja.value }
        $names[$id]=$name
    }
}
if (!$entries.Count -or !$names.Count) { throw 'Wikidata returned no biography coverage' }
$output = [ordered]@{ retrievedUTC=[DateTime]::UtcNow.ToString('yyyy-MM-dd'); byPlayer=$entries; labels=$names }
[IO.File]::WriteAllText((Join-Path $resources 'player-biographies.json'),($output | ConvertTo-Json -Depth 6 -Compress),[Text.UTF8Encoding]::new($false))
Write-Output "$($entries.Count) players, $($names.Count) places and countries."
