#!/usr/bin/env python3
"""Komut satiri arayuzu.

Web arayuzu olmadan da calisir: oyun aktarma, analiz, profil raporu ve
bulmaca uretimi terminalden yapilabilir. Toplu islemler ve zamanlanmis
gorevler icin uygundur.

    python cli.py lichess <kullanici> --max 50
    python cli.py pgn oyunlarim.pgn
    python cli.py profile --window 20
    python cli.py analyze oyun.pgn
    python cli.py puzzles --limit 30
    python cli.py serve
"""

from __future__ import annotations

import argparse
import os
import sys
import textwrap
from typing import Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import chess

from core import analyzer, engine, openings
from profiling import diagnose as diagnose_mod
from profiling.db import get_db, slugify
from ingest import pipeline, sources
from training import puzzles as puzzles_mod
from training import repertoire as repertoire_mod

WIDTH = 78
#: Komutlarin hangi profil adina calistigi: --oyuncu > SATRANC_PLAYER > ilk kendi profil.
PLAYER: Optional[str] = os.environ.get("SATRANC_PLAYER") or None


def current_player(db, create: bool = True) -> Optional[int]:
    """Profili ada ya da kisa ada (slug) gore bulur; yoksa olusturur.

    Ad verilmemisse demo olmayan ilk profil kullanilir. Hic profil yoksa ve
    ``create`` kapaliysa ``None`` doner.
    """
    if PLAYER:
        row = db.get_player_by_slug(slugify(PLAYER))
        if row is not None:
            return int(row["id"])
        return db.get_or_create_player(PLAYER) if create else None
    own = [p for p in db.list_players() if not p["is_demo"]]
    if own:
        return int(own[0]["id"])
    if not create:
        return None
    print("  Profil yok: --oyuncu 'Adın' ile bir profil adı ver (ya da web arayüzünde oluştur).")
    raise SystemExit(2)


def hr(title: str = "") -> None:
    if title:
        print(f"\n{title}")
        print("=" * WIDTH)
    else:
        print("-" * WIDTH)


def wrap(text: str, indent: str = "    ") -> str:
    return textwrap.fill(text, width=WIDTH, initial_indent=indent,
                         subsequent_indent=indent)


def progress_printer(label: str):
    def report(current: int, total: int, name: str) -> None:
        bar_width = 28
        filled = int(bar_width * current / max(1, total))
        sys.stdout.write(
            f"\r  {label} [{'█' * filled}{'·' * (bar_width - filled)}] "
            f"{current}/{total} {name[:28]:<28}"
        )
        sys.stdout.flush()
    return report


# ---------------------------------------------------------------------------
# Komutlar
# ---------------------------------------------------------------------------


def cmd_import(args: argparse.Namespace, source: str) -> int:
    db = get_db()
    player_id = current_player(db)
    hr(f"{source.upper()} aktarimi")

    try:
        if source == "lichess":
            db.update_player(player_id, lichess_username=args.username)
            fetched = sources.fetch_lichess(
                args.username, max_games=args.max, speeds=args.speeds or None,
                rated_only=args.rated, color=args.color,
            )
        elif source == "chesscom":
            db.update_player(player_id, chesscom_username=args.username)
            fetched = sources.fetch_chesscom(
                args.username, max_games=args.max, speeds=args.speeds or None,
                rated_only=args.rated, color=args.color,
            )
        else:
            with open(args.file, encoding="utf-8", errors="replace") as handle:
                text = handle.read()
            fetched = sources.fetch_pgn_text(text, username=args.username or None)
    except sources.SourceError as exc:
        print(f"  HATA: {exc}")
        return 1
    except OSError as exc:
        print(f"  Dosya okunamadi: {exc}")
        return 1

    if fetched.note:
        print(f"  Not: {fetched.note}")
    print(f"  {len(fetched.games)} oyun alindi "
          f"({fetched.skipped_variant} atlandi).")
    if not fetched.games:
        return 0

    default_color = None
    if getattr(args, "color", None) == "white":
        default_color = chess.WHITE
    elif getattr(args, "color", None) == "black":
        default_color = chess.BLACK

    pool = engine.shared_pool()
    stats = pipeline.import_games(
        db, player_id, fetched, pool=pool, profile=args.profile,
        default_color=default_color, max_new=getattr(args, "max", None),
        on_progress=progress_printer("analiz"),
    )
    print()
    print(f"  kaydedilen: {stats.stored} · zaten vardi: "
          f"{stats.skipped_duplicate} · hata: {stats.failed}")
    if stats.skipped_other:
        print(f"  {stats.skipped_other} oyun alinmadi: hangi renkle oynadigin belli degil. "
              "--username ADIN ya da --color white|black ekle.")
    for error in stats.errors[:3]:
        print(f"    ! {error}")
    print(f"  toplam oyun: {db.count_games(player_id)}")
    return 0


def cmd_analyze(args: argparse.Namespace) -> int:
    """Tek bir PGN dosyasini analiz eder ve ekrana rapor basar (kaydetmez)."""
    try:
        with open(args.file, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError as exc:
        print(f"Dosya okunamadi: {exc}")
        return 1

    games = analyzer.read_games(text, limit=args.limit)
    if not games:
        print("PGN icinde oyun bulunamadi.")
        return 1

    pool = engine.shared_pool()
    for index, game in enumerate(games, start=1):
        report = analyzer.analyze_game(game, pool=pool, profile=args.profile)
        hr(f"Oyun {index}: {report.white} — {report.black} ({report.result})")
        if report.opening:
            print(f"  Acilis: {report.opening['eco']} {report.opening['name']}")
        for color, name in ((chess.WHITE, "Beyaz"), (chess.BLACK, "Siyah")):
            print(f"  {name}: {analyzer.quick_eval_summary(report, color)}")

        errors = [m for m in report.moves if m.is_error]
        if args.color:
            want = chess.WHITE if args.color == "white" else chess.BLACK
            errors = [m for m in errors if m.color == want]
        errors.sort(key=lambda m: -m.wp_loss)
        if errors:
            hr()
            print("  En maliyetli hamleler:")
            for move in errors[:args.moves]:
                print(f"\n  {move.label} {move.symbol}")
                print(wrap(move.comment, indent="      "))
    return 0


def cmd_profile(args: argparse.Namespace) -> int:
    db = get_db()
    player_id = current_player(db)
    if db.count_games(player_id) == 0:
        print("Analiz edilmis oyun yok. Once oyun aktar:")
        print("  python cli.py lichess <kullanici> --max 30")
        return 1

    snapshot, diagnosis = diagnose_mod.full_report(
        db, player_id, window=args.window, speed=args.speed, color=args.color,
        save=args.save,
    )

    hr("PROFIL")
    print(f"  {snapshot.games} oyun · {snapshot.user_moves} hamle" +
          (f" · son {snapshot.window} oyun" if snapshot.window else ""))
    if snapshot.overall is not None:
        print(f"  Genel: %{snapshot.overall:.1f} · "
              f"isabet %{snapshot.accuracy:.1f} · ACPL {snapshot.acpl:.0f}")

    hr("BECERI BOYUTLARI")
    for metric in sorted(snapshot.chess.values(),
                         key=lambda m: m.score if m.score is not None else 999):
        score = f"%{metric.score:>5.1f}" if metric.score is not None else "    - "
        flag = "●" if metric.reliable else "○"
        print(f"  {flag} {metric.short:<14} {score}  {metric.band_label:<14} "
              f"n={metric.samples}")
        if metric.verdict:
            print(wrap(metric.verdict, indent="      "))

    hr("CTI KATMANI")
    for metric in sorted(snapshot.cti.values(),
                         key=lambda m: m.score if m.score is not None else 999):
        score = f"%{metric.score:>5.1f}" if metric.score is not None else "    - "
        print(f"  {metric.name:<40} {score}  {metric.band_label}")
        if metric.verdict:
            print(wrap(metric.verdict, indent="      "))

    hr("FAZ KIRILIMI")
    for phase in ("opening", "middlegame", "endgame"):
        data = snapshot.phases.get(phase, {})
        if not data.get("moves"):
            continue
        print(f"  {data['label']:<11} {data['moves']:>4} hamle · "
              f"ACPL {data['acpl']:>6.1f} · isabet %{data['accuracy']:>5.1f} · "
              f"hata %{data['error_rate'] * 100:>4.1f} "
              f"({data['blunders']} ciddi)")

    hr("TESHIS")
    print(wrap(diagnosis.summary, indent="  "))
    if diagnosis.strengths:
        print(f"\n  Guclu yonler: {', '.join(diagnosis.strengths)}")

    for index, finding in enumerate(diagnosis.findings, start=1):
        hr()
        print(f"  [{index}] {finding.title}  "
              f"(%{finding.score:.0f} · {finding.severity_label} oncelik)")
        for evidence in finding.evidence:
            print(wrap(f"· {evidence}", indent="      "))
        print()
        print(wrap(finding.recommendation, indent="      "))
        if finding.examples:
            samples = " · ".join(
                f"#{ex['game_id']} {ex['san']} (-{ex['wp_loss']})"
                for ex in finding.examples[:4]
            )
            print(f"      Ornekler: {samples}")

    hr("CALISMA PLANI")
    for step in diagnosis.plan:
        print(f"  {step['step']}. [{step['priority']}] {step['label']}")
        print(wrap(step["why"], indent="       "))

    if diagnosis.data_gaps:
        hr("VERI EKSIKLERI")
        for gap in diagnosis.data_gaps:
            print(wrap(f"· {gap}", indent="  "))
    return 0


def cmd_puzzles(args: argparse.Namespace) -> int:
    db = get_db()
    player_id = current_player(db)
    hr("BULMACA URETIMI")
    print("  Her aday motorla dogrulanir (cozum tek ve net olmali)…")
    result = puzzles_mod.generate(
        db, player_id, limit=args.limit, last_games=args.last_games,
        profile=args.profile, skills=args.skills or None,
    )
    print(f"  aday {result['candidates']} · denetlenen {result['checked']} · "
          f"eklenen {result['added']} · reddedilen {result['rejected']}")
    if result["by_skill"]:
        print(f"  boyuta gore: {result['by_skill']}")
    counts = db.count_puzzles(player_id)
    print(f"  toplam {counts['total']} bulmaca, {counts['due']} tanesi hazir")

    for row in db.puzzle_theme_counts(player_id):
        if row["theme"]:
            print(f"    {row['theme_label'] or row['theme']:<22} {row['n']}")
    return 0


def cmd_repertoire(args: argparse.Namespace) -> int:
    db = get_db()
    player_id = current_player(db)

    if args.search:
        hr(f"ARAMA: {args.search}")
        for row in repertoire_mod.search(args.search, limit=args.limit):
            print(f"  {row['eco']} {row['name']}")
            print(f"       {row['line']}")
        return 0

    if args.build:
        hr(f"REPERTUAR: {args.build} ({args.color})")
        result = repertoire_mod.build_from_query(
            db, player_id, query=args.build, color=args.color,
            max_depth=args.depth,
        )
        if result.get("error"):
            print(f"  HATA: {result['error']}")
            return 1
        print(f"  {result['name']} · {result['eco']} · "
              f"{result['lines']} hat · {result['cards']} kart")
        for line in result.get("sample_lines", []):
            print(f"    {line}")
        return 0

    hr("REPERTUARLAR")
    rows = db.list_repertoires(player_id)
    if not rows:
        print("  Henuz repertuar yok. Kurmak icin:")
        print("    python cli.py repertoire --build 'Italian Game' --color white")
        return 0
    for row in rows:
        print(f"  #{row['id']} {row['name']} ({row['color']}) · "
              f"{row['cards']} kart, {row['due']} tekrari gelmis")
    return 0


def cmd_games(args: argparse.Namespace) -> int:
    db = get_db()
    player_id = current_player(db)
    rows = db.list_games(player_id, limit=args.limit, color=args.color,
                         source=args.source)
    hr(f"OYUNLAR ({db.count_games(player_id)} toplam)")
    for row in rows:
        score = row["user_score"]
        mark = "+" if score == 1 else "-" if score == 0 else "="
        print(f"  #{row['id']:<4} {mark} {row['user_color']:<6} "
              f"isabet {row['accuracy'] or 0:>5.1f} ACPL {row['acpl'] or 0:>4.0f} "
              f"{(row['opening_name'] or '?')[:40]}")
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    print(f"Sunucu: http://{args.host}:{args.port}")
    uvicorn.run("web.app:app", host=args.host, port=args.port, reload=args.reload)
    return 0


def cmd_doctor(_: argparse.Namespace) -> int:
    """Kurulum kontrolu."""
    hr("KURULUM KONTROLU")
    ok = True
    try:
        path = engine.find_engine()
        print(f"  ✓ Stockfish: {path}")
    except RuntimeError as exc:
        print(f"  ✗ {exc}")
        ok = False

    book = openings.book()
    if book.size > 1000:
        print(f"  ✓ Acilis kitabi: {book.size} pozisyon")
    else:
        print(f"  ✗ Acilis kitabi eksik ({book.size} pozisyon). "
              f"data/openings/*.tsv dosyalarini indirin.")
        ok = False

    db = get_db()
    print(f"  ✓ Veritabani: {db.path}")
    for row in db.list_players():
        print(f"    profil '{row['name']}'{' (demo)' if row['is_demo'] else ''} · "
              f"{db.count_games(int(row['id']))} oyun · "
              f"{db.count_puzzles(int(row['id']))['total']} bulmaca")

    if ok:
        try:
            pool = engine.shared_pool()
            evaluation = pool.evaluate(chess.Board(), "scan")
            print(f"  ✓ Motor calisiyor: baslangic degeri "
                  f"{engine.format_cp(evaluation.cp_white)} "
                  f"(derinlik {evaluation.depth})")
        except Exception as exc:  # noqa: BLE001
            print(f"  ✗ Motor calistirilamadi: {exc}")
            ok = False
    return 0 if ok else 1


# ---------------------------------------------------------------------------
# Argumanlar
# ---------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="satranc",
        description="Satranc analiz, profilleme ve antrenman araci.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=textwrap.dedent(
            """
            ornekler:
              python cli.py doctor
              python cli.py --oyuncu "Ayşe" lichess ayse_lichess --max 50 --speeds blitz rapid
              python cli.py pgn turnuva.pgn --username "Soyad, Ad"
              python cli.py profile --window 20
              python cli.py puzzles --limit 30
              python cli.py repertoire --build "Sicilian Najdorf" --color black
              python cli.py serve
            """
        ),
    )
    parser.add_argument("--oyuncu", help="hangi profil adina (yoksa olusturulur; varsayilan: ilk kendi profilin)")
    sub = parser.add_subparsers(dest="command", required=True)

    def add_import_args(p: argparse.ArgumentParser, needs_user: bool) -> None:
        if needs_user:
            p.add_argument("username", help="platform kullanici adi")
        p.add_argument("--max", type=int, default=30, help="en fazla oyun (30)")
        p.add_argument("--speeds", nargs="*", default=[],
                       choices=["bullet", "blitz", "rapid", "classical"])
        p.add_argument("--rated", action="store_true", help="sadece dereceli")
        p.add_argument("--color", choices=["white", "black"])
        p.add_argument("--profile", default="scan",
                       choices=["scan", "standard", "deep"],
                       help="analiz derinligi (scan)")

    p_lichess = sub.add_parser("lichess", help="Lichess'ten oyun aktar")
    add_import_args(p_lichess, needs_user=True)

    p_chesscom = sub.add_parser("chesscom", help="Chess.com'dan oyun aktar")
    add_import_args(p_chesscom, needs_user=True)

    p_pgn = sub.add_parser("pgn", help="PGN dosyasindan oyun aktar")
    p_pgn.add_argument("file", help="PGN dosyasi")
    p_pgn.add_argument("--username", default="",
                       help="PGN basliklarindaki adin")
    add_import_args(p_pgn, needs_user=False)

    p_analyze = sub.add_parser("analyze",
                               help="PGN'i analiz et ve rapor bas (kaydetmez)")
    p_analyze.add_argument("file")
    p_analyze.add_argument("--profile", default="standard",
                           choices=["scan", "standard", "deep"])
    p_analyze.add_argument("--limit", type=int, default=3, help="oyun sayisi")
    p_analyze.add_argument("--moves", type=int, default=5,
                           help="gosterilecek hata sayisi")
    p_analyze.add_argument("--color", choices=["white", "black"])

    p_profile = sub.add_parser("profile", help="Profil ve teshis raporu")
    p_profile.add_argument("--window", type=int, help="son N oyun")
    p_profile.add_argument("--speed",
                           choices=["bullet", "blitz", "rapid", "classical"])
    p_profile.add_argument("--color", choices=["white", "black"])
    p_profile.add_argument("--save", action="store_true",
                           help="anlik goruntu kaydet (trend icin)")

    p_puzzles = sub.add_parser("puzzles", help="Kendi hatalarindan bulmaca uret")
    p_puzzles.add_argument("--limit", type=int, default=20)
    p_puzzles.add_argument("--last-games", type=int, default=40)
    p_puzzles.add_argument("--profile", default="standard",
                           choices=["standard", "deep"])
    p_puzzles.add_argument("--skills", nargs="*", default=[])

    p_rep = sub.add_parser("repertoire", help="Acilis repertuari")
    p_rep.add_argument("--search", help="acilis ara")
    p_rep.add_argument("--build", help="bu acilistan repertuar kur")
    p_rep.add_argument("--color", default="white", choices=["white", "black"])
    p_rep.add_argument("--depth", type=int, default=repertoire_mod.DEFAULT_DEPTH, help="yarim hamle derinligi")
    p_rep.add_argument("--limit", type=int, default=20)

    p_games = sub.add_parser("games", help="Kayitli oyunlari listele")
    p_games.add_argument("--limit", type=int, default=25)
    p_games.add_argument("--color", choices=["white", "black"])
    p_games.add_argument("--source",
                         choices=["lichess", "chesscom", "pgn", "play"])

    p_serve = sub.add_parser("serve", help="Web arayuzunu baslat")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8733)
    p_serve.add_argument("--reload", action="store_true")

    sub.add_parser("doctor", help="Kurulum kontrolu")
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    global PLAYER
    args = build_parser().parse_args(argv)
    if args.oyuncu:
        PLAYER = args.oyuncu
    try:
        if args.command == "lichess":
            return cmd_import(args, "lichess")
        if args.command == "chesscom":
            return cmd_import(args, "chesscom")
        if args.command == "pgn":
            return cmd_import(args, "pgn")
        if args.command == "analyze":
            return cmd_analyze(args)
        if args.command == "profile":
            return cmd_profile(args)
        if args.command == "puzzles":
            return cmd_puzzles(args)
        if args.command == "repertoire":
            return cmd_repertoire(args)
        if args.command == "games":
            return cmd_games(args)
        if args.command == "serve":
            return cmd_serve(args)
        if args.command == "doctor":
            return cmd_doctor(args)
    except KeyboardInterrupt:
        print("\nIptal edildi.")
        return 130
    finally:
        if args.command != "serve":
            engine.close_shared_pool()
    return 1


if __name__ == "__main__":
    sys.exit(main())
