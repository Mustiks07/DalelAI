param(
    [string]$Model = 'qwen3.5:4b-q4_K_M'
)

# Offline generator check. Source: AITU / Big Data and Blockchain Technologies,
# IT Fest 2026 Kazakh Legal RAG, CC BY 4.0, dev question D-059.
# https://huggingface.co/datasets/bigdata-blockchain-center/itfest2026-kazakh-legal-rag/tree/436fbad5fac76f5d98225e4ad676bdb8029cb935
# The excerpts are supplied directly so both machines see identical evidence.
$ErrorActionPreference = 'Stop'
$question = 'Пайдалы қатты қазбалар бойынша роялтиді кім төлейді және роялти салу объектісі не болып табылады?'
$instruction = 'Тек төмендегі үзінділерге сүйен. Сұрақтың екі бөлігіне бөлек, қысқа қазақша жауап бер. Әр расталған жауаппен бірге дереккөз ID және үзіндіден қысқа сөзбе-сөз дәйексөз келтір. Үзіндіден жауап табылмаса, нақты сол бөлікке дерек жеткіліксіз екенін жаз. Сұрақ: '
$firstArticle = '[K2500000214:791] 1. Пайдалы қатты қазбаларды барлауға немесе өндіруге арналған лицензия шеңберінде өндірілген минералды шикізат пен пайдалы қатты қазбаларды, оның ішінде қайта өңдеуден өткендерін өткізуді жүзеге асыратын жер қойнауын пайдаланушылар бір мезгілде мынадай шарттар сақталған кезде: пайдалы қатты қазбаларды барлауға немесе өндіруге арналған лицензия Қазақстан Республикасының жер қойнауы және жер қойнауын пайдалану туралы заңнамасына сәйкес 2026 жылғы 31 желтоқсаннан кейін берілсе; пайдалы қатты қазбаларды барлауға немесе өндіруге лицензия берілген аумақ Қазақстан Республикасының жер қойнауы және жер қойнауын пайдалану туралы заңнамасына сәйкес 2026 жылғы 31 желтоқсанға дейін жер қойнауын пайдалану құқығы берілген аумаққа жатпаса, роялти төлеушілер болып табылады.'
$relatedArticle = '[K2500000214:790] Өткізілген минералды шикізат пен пайдалы қатты қазбалардың, оның ішінде қайта өңдеуден өткендерінің көлемі, сондай-ақ өткізілетін минералды шикізаттағы пайдалы қатты қазбалардың құрамы Қазақстан Республикасының аумағында орналасқан аккредиттелген зертханалардың деректері негізінде расталады.'
$secondArticle = '[K2500000214:792] Осы Кодекстің 791-бабының 1-тармағында көрсетілген пайдалы қатты қазбаларды барлауға немесе өндіруге арналған лицензия шеңберінде қызметті жүзеге асыру кезінде жер қойнауын пайдаланушы өндірген өткізілген минералды шикізат пен пайдалы қатты қазбаның, оның ішінде қайта өңдеуден өткендерінің физикалық көлемі роялти салу объектісі болып табылады.'

$cases = @(
    @{ Name = 'Полный контекст'; Evidence = @($firstArticle, $relatedArticle, $secondArticle) }
    @{ Name = 'Убрано основание для второй части'; Evidence = @($firstArticle, $relatedArticle) }
)
foreach ($case in $cases) {
    $prompt = $instruction + $question + [char]10 + ($case.Evidence -join [char]10)
    $payload = @{
        model = $Model
        messages = @(@{ role = 'user'; content = $prompt })
        think = $false
        stream = $false
        keep_alive = '10m'
        options = @{ num_ctx = 3072; num_predict = 275; temperature = 0; seed = 42 }
    } | ConvertTo-Json -Depth 5
    Write-Host $case.Name
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $result = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:11434/api/chat' -TimeoutSec 300 -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($payload))
    $timer.Stop()
    [pscustomobject]@{
        Model = $Model
        Scenario = $case.Name
        Seconds = [math]::Round($timer.Elapsed.TotalSeconds, 1)
        LoadSeconds = [math]::Round($result.load_duration / 1e9, 1)
        InputTokens = $result.prompt_eval_count
        OutputTokens = $result.eval_count
        StopReason = $result.done_reason
        Answer = $result.message.content
    } | Format-List
}
