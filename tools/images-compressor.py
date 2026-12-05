#!/usr/bin/env python3
"""
Recomprime os .webp do site pra ele carregar mais rápido no celular.

SEGURO: nunca mexe nas suas imagens originais. Ele gera as versões menores
numa pasta separada ("assets-otimizado"), só dos arquivos que realmente
ficaram menores. Você confere, e depois copia essa pasta por cima de "assets".

COMO USAR
  1. Instale o Pillow (uma vez):        pip install pillow
  2. Coloque este arquivo na pasta do site (onde fica a pasta "assets").
  3. Veja o que ele faria, sem gravar nada:   python otimizar_imagens.py
  4. Gere as imagens otimizadas:               python otimizar_imagens.py --aplicar
  5. Confira a pasta "assets-otimizado" (abra algumas capas e banners).
  6. Copie o conteúdo de "assets-otimizado" por cima de "assets" e suba pro GitHub.

Se algo ficar com qualidade ruim, mude QUALIDADE / LIMITES lá embaixo e rode de
novo (ele sempre parte dos originais).
"""
import argparse
import io
import sys
from pathlib import Path

from PIL import Image

# ── Ajustes ─────────────────────────────────────────────────────────────
# Qualidade do WebP (0-100). 80 costuma ser indistinguível na tela do celular.
QUALIDADE = 80

# Maior lado permitido (em pixels) por tipo de pasta. Imagem menor que isso
# NÃO é ampliada. A primeira regra que casar com o caminho é usada.
LIMITES = [
    ("-banner", 1600),   # myranks-banner, plantowatch-banner, watchingnow-banner
    ("-search", 800),    # miniaturas horizontais de busca / fundo dos cards
    ("-sequels", 1000),  # Announced Sequels
    ("/extras/", 1000),  # best-episodes, characters, individual-seasons, upcoming
    ("", 1000),          # capas (myranks, plantowatch, watchingnow) e o resto
]

# Só troca se a nova for pelo menos esse % menor que a original.
GANHO_MINIMO = 0.10

# Ícones do app/favicon nunca são tocados.
IGNORAR = ("/icons/",)
# ────────────────────────────────────────────────────────────────────────


def limite_para(caminho_posix: str) -> int:
    for trecho, limite in LIMITES:
        if trecho in caminho_posix:
            return limite
    return LIMITES[-1][1]


def mb(n: int) -> str:
    return f"{n / 1024 / 1024:.1f} MB"


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")

    ap = argparse.ArgumentParser()
    ap.add_argument("--aplicar", action="store_true",
                    help="grava as imagens otimizadas (sem isso, só mostra o resumo)")
    ap.add_argument("--origem", default="assets", help="pasta das imagens (padrão: assets)")
    ap.add_argument("--saida", default="assets-otimizado", help="pasta de saída")
    args = ap.parse_args()

    origem = Path(args.origem)
    saida = Path(args.saida)
    if not origem.is_dir():
        print(f'Pasta "{origem}" não encontrada. Rode o script na pasta do site.')
        return 1

    arquivos = sorted(origem.rglob("*.webp"))
    if not arquivos:
        print("Nenhum .webp encontrado.")
        return 1

    total_antes = total_depois = 0
    trocados = pulados = erros = 0
    por_pasta = {}

    for i, arq in enumerate(arquivos, 1):
        posix = "/" + arq.as_posix()
        if any(t in posix for t in IGNORAR):
            continue
        tam_antes = arq.stat().st_size
        pasta = arq.parent.as_posix()
        stats = por_pasta.setdefault(pasta, [0, 0, 0])  # antes, depois, qtd
        stats[0] += tam_antes
        stats[2] += 1
        total_antes += tam_antes
        try:
            with Image.open(arq) as im:
                if getattr(im, "n_frames", 1) > 1:   # WebP animado: não mexe
                    pulados += 1
                    stats[1] += tam_antes
                    total_depois += tam_antes
                    continue
                im.load()
                limite = limite_para(posix)
                img = im.copy()
                if max(img.size) > limite:
                    img.thumbnail((limite, limite), Image.LANCZOS)
                destino = saida / arq.relative_to(origem)
                tem_alpha = img.mode in ("RGBA", "LA") or "transparency" in img.info
                img = img.convert("RGBA" if tem_alpha else "RGB")
                # Mede o resultado em memória antes de decidir gravar.
                buf = io.BytesIO()
                img.save(buf, "WEBP", quality=QUALIDADE, method=6)
                tam_depois = buf.tell()
        except Exception as e:  # arquivo corrompido, formato estranho etc.
            erros += 1
            stats[1] += tam_antes
            total_depois += tam_antes
            print(f"[erro] {arq}: {e}")
            continue

        if tam_depois <= tam_antes * (1 - GANHO_MINIMO):
            trocados += 1
            stats[1] += tam_depois
            total_depois += tam_depois
            if args.aplicar:
                destino.parent.mkdir(parents=True, exist_ok=True)
                destino.write_bytes(buf.getvalue())
        else:
            pulados += 1
            stats[1] += tam_antes
            total_depois += tam_antes
        if i % 50 == 0:
            print(f"  ... {i}/{len(arquivos)}")

    print()
    print(f"{'pasta':<60} {'qtd':>4} {'antes':>9} {'depois':>9}")
    for pasta, (a, d, q) in sorted(por_pasta.items()):
        print(f"{pasta:<60} {q:>4} {mb(a):>9} {mb(d):>9}")
    print()
    print(f"Total: {mb(total_antes)} -> {mb(total_depois)} "
          f"(economia de {mb(total_antes - total_depois)})")
    print(f"Reduzidas: {trocados} | mantidas como estavam: {pulados} | erros: {erros}")
    if args.aplicar:
        print(f'\nPronto. Confira a pasta "{saida}" e copie por cima de "{origem}".')
    else:
        print("\n(Simulação: nada foi gravado. Rode com --aplicar pra gerar as imagens.)")
    return 0


if __name__ == "__main__":
    sys.exit(main())