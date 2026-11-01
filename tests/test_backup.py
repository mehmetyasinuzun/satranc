import chess
import pytest
from fastapi.testclient import TestClient

from profiling import db as pdb

H = {"X-Satranc": "1"}


@pytest.fixture()
def client(tmp_path):
    database = pdb.Database(str(tmp_path / "yedek.db"))
    pdb.set_db(database)
    from web.app import app
    yield TestClient(app), database
    pdb.set_db(None)


def _seed(client, database):
    pid = client.post("/api/profiles", json={"name": "Yedekçi"}, headers=H).json()["profile"]["id"]
    database.add_puzzle(pid, fen=chess.STARTING_FEN, side_to_move="white", solution_uci="e2e4",
                        solution_san="e4", theme="test")
    database.create_repertoire(pid, "İtalyan", "white")
    return pid


def test_backup_roundtrip(client):
    api, database = client
    pid = _seed(api, database)
    assert api.get("/api/backup/info").json()["last_backup"] is None

    response = api.get("/api/backup")
    assert response.status_code == 200
    data = response.content
    assert data[:16] == pdb.SQLITE_HEADER
    assert 'filename="satranc-yedek-' in response.headers["content-disposition"]
    assert api.get("/api/backup/info").json()["last_backup"]

    api.delete(f"/api/profiles/{pid}", headers=H)
    api.post("/api/profiles", json={"name": "Sonradan"}, headers=H)
    assert [p["name"] for p in database.list_players()] == ["Sonradan"]

    restored = api.post("/api/backup/restore", content=data,
                        headers={**H, "Content-Type": "application/octet-stream"})
    assert restored.status_code == 200, restored.text
    assert restored.json()["players"] == 1
    assert [p["name"] for p in database.list_players()] == ["Yedekçi"]
    assert database.count_puzzles(pid)["total"] == 1
    assert [r["name"] for r in database.list_repertoires(pid)] == ["İtalyan"]
    assert database.generation == 1


def test_restore_rejects_foreign_files(client, tmp_path):
    api, database = client
    _seed(api, database)
    headers = {**H, "Content-Type": "application/octet-stream"}

    bad = api.post("/api/backup/restore", content=b"PGN degil" * 20, headers=headers)
    assert bad.status_code == 400 and "SQLite" in bad.json()["detail"]

    other = pdb.Database(str(tmp_path / "yeni.db"))
    other.execute("UPDATE meta SET value='99' WHERE key='schema_version'")
    newer = api.post("/api/backup/restore", content=other.snapshot(), headers=headers)
    assert newer.status_code == 400 and "yeni" in newer.json()["detail"]

    import sqlite3
    plain = sqlite3.connect(":memory:")
    plain.execute("CREATE TABLE x(a)")
    foreign = api.post("/api/backup/restore", content=plain.serialize(), headers=headers)
    assert foreign.status_code == 400
    assert [p["name"] for p in database.list_players()] == ["Yedekçi"]
