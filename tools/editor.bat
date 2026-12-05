@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul 2>&1

title Anime Manager
color 07

for %%I in ("%~dp0..") do set "base=%%~fI"
set "res=%temp%\anime_res.txt"
set "esc=0"

rem Descrições mostradas (em cinza) quando o número da opção é digitado no menu.
set "hints=%temp%\anime_hints.txt"
> "%hints%" echo 1=Move as imagens de um anime de uma lista para outra
>> "%hints%" echo 2=Copia as imagens de um anime de uma lista para outra
>> "%hints%" echo 3=Apaga de vez as imagens de um anime
>> "%hints%" echo 4=Mostra as imagens que existem só na Pasta Principal ou só na Pasta Search
>> "%hints%" echo 5=Procura imagens que não estão no formato .webp
>> "%hints%" echo 6=Fecha o Anime Manager

:MENU
cls
echo.
echo Anime Manager
echo.
echo 1 - Move Images
echo 2 - Copy Images
echo 3 - Del Images
echo.
echo 4 - Compare Folders
echo 5 - Check WebP
echo.
echo 6 - Exit
echo.
call :ASK "Escolha uma opção:" op "" "%hints%"
if "%esc%"=="1" goto MENU

if "%op%"=="1" goto MOVER
if "%op%"=="2" goto COPIAR
if "%op%"=="3" goto DELETAR
if "%op%"=="4" goto COMPARAR
if "%op%"=="5" goto CHECK_WEBP
if "%op%"=="6" goto SAIR

call :PAUSA "Opção inválida."
goto MENU

:MOVER
cls
echo.
echo 1 - Plan to Watch
echo 2 - Watching Now
echo 3 - MyRanks
echo.
set "origem="
set "destino="
set "anime="

call :ASK "Origem:" origem
if "%esc%"=="1" goto MENU
if "%origem%"=="1" goto MOVER_ORIGEM_OK
if "%origem%"=="2" goto MOVER_ORIGEM_OK
if "%origem%"=="3" goto MOVER_ORIGEM_OK
call :PAUSA "Origem inválida."
goto MENU

:MOVER_ORIGEM_OK
call :ASK "Destino:" destino
if "%esc%"=="1" goto MENU
if "%destino%"=="1" goto MOVER_DESTINO_OK
if "%destino%"=="2" goto MOVER_DESTINO_OK
if "%destino%"=="3" goto MOVER_DESTINO_OK
call :PAUSA "Destino inválido."
goto MENU

:MOVER_DESTINO_OK
if "%origem%"=="%destino%" (
    call :PAUSA "A origem e o destino não podem ser iguais."
    goto MENU
)

call :SET_GROUP "%origem%" origem
call :SET_GROUP "%destino%" destino

set "cand=%temp%\anime_cand.txt"
break > "%cand%"
for %%N in (1 2 3 4) do call :LIST_NAMES "!origem%%N!"

call :ASK "ID ou nome do anime:" anime "%cand%"
if "%esc%"=="1" goto MENU
if not defined anime (
    call :PAUSA "O nome do anime não pode ficar vazio."
    goto MENU
)

cls
echo.
echo Anime : !origemName!  -^>  !destinoName!
echo ID    : !anime!
echo.

set /a found=0
for %%N in (1 2 3 4) do (
    set "p=!origem%%N!"
    call :FIND_MATCHING "!p!"
)

if !found! EQU 0 (
    echo Nenhum arquivo encontrado.
    call :PAUSA_MENU_L
    goto MENU
)

if !found! EQU 1 (
    echo Encontrado: 1 arquivo
) else (
    echo Encontrados: !found! arquivos
)
echo.
set "confirm="
call :ASK "Confirmar movimento? S/N:" confirm
if "%esc%"=="1" goto MENU
if /i not "%confirm%"=="S" (
    call :PAUSA "Movimento cancelado."
    goto MENU
)

echo.
set /a moved=0

for %%N in (1 2 3) do (
    set "src=!origem%%N!"
    set "dst=!destino%%N!"
    call :MOVE_MATCHING "!src!" "!dst!" "IMAGEM"
)

set "src=!origem4!"
set "dst=!destino4!"
call :MOVE_MATCHING "!src!" "!dst!" "BANNER"

if !moved! EQU 0 (
    echo Nenhum arquivo foi movido.
) else (
    echo.
    if !moved! EQU 1 (
        echo Total movido: 1 arquivo.
    ) else (
        echo Total movido: !moved! arquivos.
    )
)
call :PAUSA_MENU_L
goto MENU

:COPIAR
cls
echo.
echo 1 - Plan to Watch
echo 2 - Watching Now
echo 3 - MyRanks
echo.
set "origem="
set "destino="
set "anime="

call :ASK "Origem:" origem
if "%esc%"=="1" goto MENU
if "%origem%"=="1" goto COPIAR_ORIGEM_OK
if "%origem%"=="2" goto COPIAR_ORIGEM_OK
if "%origem%"=="3" goto COPIAR_ORIGEM_OK
call :PAUSA "Origem inválida."
goto MENU

:COPIAR_ORIGEM_OK
call :ASK "Destino:" destino
if "%esc%"=="1" goto MENU
if "%destino%"=="1" goto COPIAR_DESTINO_OK
if "%destino%"=="2" goto COPIAR_DESTINO_OK
if "%destino%"=="3" goto COPIAR_DESTINO_OK
call :PAUSA "Destino inválido."
goto MENU

:COPIAR_DESTINO_OK
if "%origem%"=="%destino%" (
    call :PAUSA "A origem e o destino não podem ser iguais."
    goto MENU
)

call :SET_GROUP "%origem%" origem
call :SET_GROUP "%destino%" destino

set "cand=%temp%\anime_cand.txt"
break > "%cand%"
for %%N in (1 2 3 4) do call :LIST_NAMES "!origem%%N!"

call :ASK "ID ou nome do anime:" anime "%cand%"
if "%esc%"=="1" goto MENU
if not defined anime (
    call :PAUSA "O nome do anime não pode ficar vazio."
    goto MENU
)

cls
echo.
echo Anime : !origemName!  -^>  !destinoName!
echo ID    : !anime!
echo.

set /a found=0
for %%N in (1 2 3 4) do (
    set "p=!origem%%N!"
    call :FIND_MATCHING "!p!"
)

if !found! EQU 0 (
    echo Nenhum arquivo encontrado.
    call :PAUSA_MENU_L
    goto MENU
)

if !found! EQU 1 (
    echo Encontrado: 1 arquivo
) else (
    echo Encontrados: !found! arquivos
)
echo.
set "confirm="
call :ASK "Confirmar cópia? S/N:" confirm
if "%esc%"=="1" goto MENU
if /i not "%confirm%"=="S" (
    call :PAUSA "Cópia cancelada."
    goto MENU
)

echo.
set /a copied=0

for %%N in (1 2 3) do (
    set "src=!origem%%N!"
    set "dst=!destino%%N!"
    call :COPY_MATCHING "!src!" "!dst!" "IMAGEM"
)

set "src=!origem4!"
set "dst=!destino4!"
call :COPY_MATCHING "!src!" "!dst!" "BANNER"

if !copied! EQU 0 (
    echo Nenhum arquivo foi copiado.
) else (
    echo.
    if !copied! EQU 1 (
        echo Total copiado: 1 arquivo.
    ) else (
        echo Total copiado: !copied! arquivos.
    )
)
call :PAUSA_MENU_L
goto MENU

:DELETAR
cls
echo.
echo 1 - Plan to Watch
echo 2 - Watching Now
echo 3 - MyRanks
echo.
set "grupo="
set "anime="

call :ASK "Grupo:" grupo
if "%esc%"=="1" goto MENU
if "%grupo%"=="1" goto DELETE_GROUP_OK
if "%grupo%"=="2" goto DELETE_GROUP_OK
if "%grupo%"=="3" goto DELETE_GROUP_OK
call :PAUSA "Grupo inválido."
goto MENU

:DELETE_GROUP_OK
call :SET_GROUP "%grupo%" apagar

set "cand=%temp%\anime_cand.txt"
break > "%cand%"
for %%N in (1 2 3 4) do call :LIST_NAMES "!apagar%%N!"

call :ASK "ID ou nome do anime:" anime "%cand%"
if "%esc%"=="1" goto MENU
if not defined anime (
    call :PAUSA "O nome do anime não pode ficar vazio."
    goto MENU
)

cls
echo.
echo Grupo : !apagarName!
echo ID    : !anime!
echo.

set /a found=0

if "%grupo%"=="3" goto DELETE_MYRanks

for %%N in (1 2 3) do (
    set "p=!apagar%%N!"
    call :FIND_MATCHING "!p!"
)
goto DELETE_CHECK

:DELETE_MYRanks
for %%N in (1 2 3 4) do (
    set "p=!apagar%%N!"
    call :FIND_MATCHING "!p!"
)

:DELETE_CHECK
if !found! EQU 0 (
    echo Nenhum arquivo encontrado.
    call :PAUSA_MENU_L
    goto MENU
)

if !found! EQU 1 (
    echo Encontrado: 1 arquivo
) else (
    echo Encontrados: !found! arquivos
)
echo A exclusão será permanente.
echo.
set "confirm="
call :ASK "Confirmar exclusão? S/N:" confirm
if "%esc%"=="1" goto MENU
if /i not "%confirm%"=="S" (
    call :PAUSA "Exclusão cancelada."
    goto MENU
)

set /a deleted=0

echo.

if "%grupo%"=="3" goto DELETE_FOUR

for %%N in (1 2 3) do (
    set "p=!apagar%%N!"
    call :DELETE_MATCHING "!p!"
)
goto DELETE_END

:DELETE_FOUR
for %%N in (1 2 3 4) do (
    set "p=!apagar%%N!"
    call :DELETE_MATCHING "!p!"
)

:DELETE_END
if !deleted! EQU 0 (
    echo Nenhum arquivo foi deletado.
) else (
    echo.
    if !deleted! EQU 1 (
        echo Total deletado: 1 arquivo.
    ) else (
        echo Total deletado: !deleted! arquivos.
    )
)
call :PAUSA_MENU_L
goto MENU

:COMPARAR
cls
echo.
echo 1 - Plan to Watch
echo 2 - Watching Now
echo 3 - MyRanks
echo.
set "grupo="

call :ASK "Grupo:" grupo
if "%esc%"=="1" goto MENU
if "%grupo%"=="1" goto COMPARE_GROUP_OK
if "%grupo%"=="2" goto COMPARE_GROUP_OK
if "%grupo%"=="3" goto COMPARE_GROUP_OK
call :PAUSA "Grupo inválido."
goto MENU

:COMPARE_GROUP_OK
call :SET_GROUP "%grupo%" cmp

cls
echo.
echo Comparar: !cmpName!
echo.

call :COUNT_FILES "!cmp1!" cntA
call :COUNT_FILES "!cmp2!" cntB
echo Pasta Principal : !cntA! imagens
echo Pasta Search    : !cntB! imagens
echo.

echo Só na Pasta Search (não existem na Pasta Principal):
call :LIST_ONLY "!cmp2!" "!cmp1!" onlyB
if !onlyB! EQU 0 echo   nenhum
echo.

echo Só na Pasta Principal (sem versão na Pasta Search):
call :LIST_ONLY "!cmp1!" "!cmp2!" onlyA
if !onlyA! EQU 0 echo   nenhum
echo.
call :PAUSA_MENU_L
goto MENU

:CHECK_WEBP
cls
echo.
echo Verificando se todas as imagens são .webp...
echo.
set /a total=0
set /a bad=0
call :CHECK_DIR "%base%\assets\images"
call :CHECK_DIR "%base%\assets\logos"
echo.
echo Arquivos verificados : !total!
if !bad! EQU 0 (
    echo Todos os arquivos estão em .webp.
) else (
    echo Fora do formato .webp : !bad!
)
echo.
call :PAUSA_MENU_L
goto MENU

:SAIR
cls
echo.
echo      Anime Manager encerrado.
echo.
endlocal
exit /b

:SET_GROUP
set "num=%~1"
set "prefix=%~2"

set "%prefix%1="
set "%prefix%2="
set "%prefix%3="
set "%prefix%4="
set "%prefix%Name="

if "%num%"=="1" (
    set "%prefix%Name=Plan to Watch"
    set "%prefix%1=%base%\assets\images\plantowatch-images\plantowatch"
    set "%prefix%2=%base%\assets\images\plantowatch-images\plantowatch-search"
    set "%prefix%3=%base%\assets\images\plantowatch-images\plantowatch-sequels"
    set "%prefix%4=%base%\assets\images\plantowatch-images\plantowatch-banner"
    exit /b
)

if "%num%"=="2" (
    set "%prefix%Name=Watching Now"
    set "%prefix%1=%base%\assets\images\watchingnow-images\watchingnow"
    set "%prefix%2=%base%\assets\images\watchingnow-images\watchingnow-search"
    set "%prefix%3=%base%\assets\images\watchingnow-images\watchingnow-sequels"
    set "%prefix%4=%base%\assets\images\watchingnow-images\watchingnow-banner"
    exit /b
)

if "%num%"=="3" (
    set "%prefix%Name=MyRanks"
    set "%prefix%1=%base%\assets\images\myranks-images\myranks"
    set "%prefix%2=%base%\assets\images\myranks-images\myranks-search"
    set "%prefix%3=%base%\assets\images\myranks-images\myranks-sequels"
    set "%prefix%4=%base%\assets\images\myranks-images\myranks-banner"
    exit /b
)
exit /b

:MOVE_MATCHING
set "src=%~1"
set "dst=%~2"
set "label=%~3"
if not exist "%src%\" exit /b
if not exist "%dst%\" mkdir "%dst%" >nul 2>&1

for /f "delims=" %%F in ('dir /b /a-d "%src%\*" 2^>nul') do (
    if /i "%%~nF"=="%anime%" (
        move /Y "%src%\%%F" "%dst%\%%F" >nul 2>&1
        if not errorlevel 1 (
            if /i "%label%"=="BANNER" (
                echo [OK] Banner movido: %%F
            ) else (
                echo [OK] Imagem movida: %%F
            )
            set /a moved+=1
        ) else (
            echo [X] Erro ao mover: %%F
        )
    )
)
exit /b

:COPY_MATCHING
set "src=%~1"
set "dst=%~2"
set "label=%~3"
if not exist "%src%\" exit /b
if not exist "%dst%\" mkdir "%dst%" >nul 2>&1

for /f "delims=" %%F in ('dir /b /a-d "%src%\*" 2^>nul') do (
    if /i "%%~nF"=="%anime%" (
        copy /Y "%src%\%%F" "%dst%\%%F" >nul 2>&1
        if not errorlevel 1 (
            if /i "%label%"=="BANNER" (
                echo [OK] Banner copiado: %%F
            ) else (
                echo [OK] Imagem copiada: %%F
            )
            set /a copied+=1
        ) else (
            echo [X] Erro ao copiar: %%F
        )
    )
)
exit /b

:FIND_MATCHING
set "p=%~1"
if not exist "%p%\" exit /b

for /f "delims=" %%F in ('dir /b /a-d "%p%\*" 2^>nul') do (
    if /i "%%~nF"=="%anime%" (
        set /a found+=1
    )
)
exit /b

:DELETE_MATCHING
set "p=%~1"
if not exist "%p%\" exit /b

for /f "delims=" %%F in ('dir /b /a-d "%p%\*" 2^>nul') do (
    if /i "%%~nF"=="%anime%" (
        del /Q "%p%\%%F" >nul 2>&1
        if not errorlevel 1 (
            echo [OK] Deletado: %%F
            set /a deleted+=1
        ) else (
            echo [X] Não foi possível deletar: %%F
        )
    )
)
exit /b

:COUNT_FILES
set "p=%~1"
set "%~2=0"
if not exist "%p%\" exit /b
for /f "delims=" %%F in ('dir /b /a-d "%p%\*" 2^>nul') do set /a %~2+=1
exit /b

:LIST_ONLY
set "from=%~1"
set "other=%~2"
set "%~3=0"
if not exist "%from%\" exit /b
for /f "delims=" %%F in ('dir /b /a-d "%from%\*" 2^>nul') do (
    if not exist "%other%\%%F" (
        echo   %%F
        set /a %~3+=1
    )
)
exit /b

:CHECK_DIR
set "d=%~1"
if not exist "%d%\" exit /b
for /f "delims=" %%F in ('dir /s /b /a-d "%d%" 2^>nul') do (
    set /a total+=1
    if /i not "%%~xF"==".webp" (
        set "f=%%F"
        echo [X] !f:%base%\=!
        set /a bad+=1
    )
)
exit /b

:PAUSA
set "msg=%~1"
echo.
echo [^^!] %msg%
pause >nul
exit /b

:LIST_NAMES
set "p=%~1"
if not exist "%p%\" exit /b
for /f "delims=" %%F in ('dir /b /a-d "%p%\*" 2^>nul') do >>"%cand%" echo %%~nF
exit /b

:PAUSA_MENU_L
echo Pressione qualquer tecla para voltar ao início...
pause >nul
exit /b

:ASK
set "esc=0"
set "%~2="
del "%res%" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ghost.ps1" -Prompt "%~1" -Candidates "%~3" -Hints "%~4" -Result "%res%"
if errorlevel 1 set "esc=1"
if "%esc%"=="0" if exist "%res%" set /p "%~2=" <"%res%"
exit /b