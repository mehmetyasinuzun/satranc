-- Sefer verisi olan surum 7 veritabani: commit f67a5d7 koduyla uretildi (P14 goc testi icin).
BEGIN TRANSACTION;
CREATE TABLE campaign_ledger (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    delta       INTEGER NOT NULL,
    balance     INTEGER NOT NULL CHECK (balance >= 0),
    reason      TEXT NOT NULL,
    kind        TEXT NOT NULL,
    mission_key TEXT,
    live_id     INTEGER
);
INSERT INTO "campaign_ledger" VALUES(1,1,'2026-11-28T17:44:16+00:00',20,20,'Sefer başlangıç ödeneği','start',NULL,NULL);
INSERT INTO "campaign_ledger" VALUES(2,1,'2026-11-28T17:44:16+00:00',-5,15,'Ek süre: +60 sn','time','tr-01-g1041',1);
INSERT INTO "campaign_ledger" VALUES(3,1,'2026-11-28T17:44:16+00:00',15,30,'Tatbikat: Sea Turtle tarzında kırmızı takım: zafer','mission','tr-01-g1041',1);
INSERT INTO "campaign_ledger" VALUES(4,1,'2026-11-28T17:44:17+00:00',-3,27,'Savunma: NEODYMIUM: kayıp','mission','tr-02-g0055',2);
INSERT INTO "campaign_ledger" VALUES(5,1,'2026-11-28T17:44:17+00:00',15,42,'Savunma: NEODYMIUM: zafer','mission','tr-02-g0055',3);
INSERT INTO "campaign_ledger" VALUES(6,1,'2026-11-28T17:44:17+00:00',15,57,'Savunma: CopyKittens: zafer','mission','tr-03-g0052',4);
INSERT INTO "campaign_ledger" VALUES(7,1,'2026-11-28T17:44:18+00:00',15,72,'Savunma: PROMETHIUM: zafer','mission','tr-04-g0056',5);
INSERT INTO "campaign_ledger" VALUES(8,1,'2026-11-28T17:44:18+00:00',15,87,'Üs savunması: Moses Staff: zafer','mission','tr-05-g1009',6);
INSERT INTO "campaign_ledger" VALUES(9,1,'2026-11-28T17:44:18+00:00',15,102,'Savunma: Stealth Falcon: zafer','mission','ae-01-g0038',7);
INSERT INTO "campaign_ledger" VALUES(10,1,'2026-11-28T17:44:18+00:00',15,117,'Savunma: DragonOK: zafer','mission','atfedilmemis-01-g0017',8);
INSERT INTO "campaign_ledger" VALUES(11,1,'2026-11-28T17:44:19+00:00',-1,116,'Vaka (Olay): yanlış','case',NULL,NULL);
CREATE TABLE campaign_progress (
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    mission_key TEXT NOT NULL,
    wins        INTEGER DEFAULT 0,
    draws       INTEGER DEFAULT 0,
    losses      INTEGER DEFAULT 0,
    last_result TEXT,
    last_live_id INTEGER,
    updated_at  TEXT,
    PRIMARY KEY (player_id, mission_key)
);
INSERT INTO "campaign_progress" VALUES(1,'tr-01-g1041',1,0,0,'win',1,'2026-11-28T17:44:16+00:00');
INSERT INTO "campaign_progress" VALUES(1,'tr-02-g0055',1,0,1,'win',3,'2026-11-28T17:44:17+00:00');
INSERT INTO "campaign_progress" VALUES(1,'tr-03-g0052',1,0,0,'win',4,'2026-11-28T17:44:17+00:00');
INSERT INTO "campaign_progress" VALUES(1,'tr-04-g0056',1,0,0,'win',5,'2026-11-28T17:44:18+00:00');
INSERT INTO "campaign_progress" VALUES(1,'tr-05-g1009',1,0,0,'win',6,'2026-11-28T17:44:18+00:00');
INSERT INTO "campaign_progress" VALUES(1,'ae-01-g0038',1,0,0,'win',7,'2026-11-28T17:44:18+00:00');
INSERT INTO "campaign_progress" VALUES(1,'atfedilmemis-01-g0017',1,0,0,'win',8,'2026-11-28T17:44:18+00:00');
CREATE TABLE campaign_results (
    live_id     INTEGER PRIMARY KEY,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    mission_key TEXT NOT NULL,
    outcome     TEXT NOT NULL,
    result      TEXT,
    termination TEXT,
    delta       INTEGER DEFAULT 0,
    unlocked    TEXT,
    created_at  TEXT NOT NULL
);
INSERT INTO "campaign_results" VALUES(1,1,'tr-01-g1041','win','1-0','Süre bitti',15,'[{"type": "mission", "key": "tr-02-g0055", "title": "Savunma: NEODYMIUM"}]','2026-11-28T17:44:16+00:00');
INSERT INTO "campaign_results" VALUES(2,1,'tr-02-g0055','loss','1-0','Terk',-3,'[]','2026-11-28T17:44:17+00:00');
INSERT INTO "campaign_results" VALUES(3,1,'tr-02-g0055','win','0-1','Süre bitti',15,'[{"type": "mission", "key": "tr-03-g0052", "title": "Savunma: CopyKittens"}]','2026-11-28T17:44:17+00:00');
INSERT INTO "campaign_results" VALUES(4,1,'tr-03-g0052','win','0-1','Süre bitti',15,'[{"type": "mission", "key": "tr-04-g0056", "title": "Savunma: PROMETHIUM"}]','2026-11-28T17:44:17+00:00');
INSERT INTO "campaign_results" VALUES(5,1,'tr-04-g0056','win','0-1','Süre bitti',15,'[{"type": "mission", "key": "tr-05-g1009", "title": "Üs savunması: Moses Staff"}]','2026-11-28T17:44:18+00:00');
INSERT INTO "campaign_results" VALUES(6,1,'tr-05-g1009','win','0-1','Süre bitti',15,'[{"type": "mission", "key": "ae-01-g0038", "title": "Savunma: Stealth Falcon"}, {"type": "mission", "key": "atfedilmemis-01-g0017", "title": "Savunma: DragonOK"}, {"type": "region", "key": "ae", "name": "Birleşik Arap Emirlikleri"}, {"type": "region", "key": "atfedilmemis", "name": "Atfedilmemiş"}]','2026-11-28T17:44:18+00:00');
INSERT INTO "campaign_results" VALUES(7,1,'ae-01-g0038','win','0-1','Süre bitti',15,'[{"type": "mission", "key": "ae-02-g0038", "title": "Operasyon: Stealth Falcon"}]','2026-11-28T17:44:18+00:00');
INSERT INTO "campaign_results" VALUES(8,1,'atfedilmemis-01-g0017','win','0-1','Süre bitti',15,'[{"type": "mission", "key": "atfedilmemis-02-g0055", "title": "Operasyon: NEODYMIUM"}]','2026-11-28T17:44:18+00:00');
CREATE TABLE case_cards (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    card_key  TEXT NOT NULL,
    due_at    REAL,
    data      TEXT NOT NULL,
    PRIMARY KEY (player_id, card_key)
);
INSERT INTO "case_cards" VALUES(1,'G0045|incident',1795888459.074589,'{"key": "G0045|incident", "group": "G0045", "kind": "incident", "reps": 0, "lapses": 1, "ease": 2.3, "interval_days": 0.00694, "due_at": 1795888459.074589, "last_at": 1795887859.074589, "seen": 1, "correct": 0, "next_in": "10 dakika sonra"}');
CREATE TABLE case_issued (
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    issued_at   REAL NOT NULL,
    origin      TEXT,
    mission_key TEXT,
    answered    INTEGER DEFAULT 0,
    PRIMARY KEY (player_id, question_id)
);
INSERT INTO "case_issued" VALUES(1,'case-7dd95735d821e5e0',1795887859.0715148,'practice',NULL,1);
CREATE TABLE case_results (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at  REAL NOT NULL,
    question_id TEXT NOT NULL,
    kind        TEXT,
    difficulty  INTEGER,
    correct     INTEGER NOT NULL,
    points      INTEGER,
    intel_delta INTEGER,
    elapsed_ms  INTEGER,
    card_key    TEXT,
    mission_key TEXT,
    data        TEXT NOT NULL
);
INSERT INTO "case_results" VALUES(1,1,1795887859.0746849,'case-7dd95735d821e5e0','incident',1,0,-25,-1,1,'G0045|incident',NULL,'{"id": "case-7dd95735d821e5e0", "kind": "incident", "subform": "incident", "difficulty": 1, "correct": false, "answer": {"id": "G0045", "label": "menuPass"}, "chosen": {"id": "G0059", "label": "Magic Hound"}, "points": -25, "base": 0, "speed_bonus": 0, "penalty": 25, "elapsed_ms": 1.9183158874511719, "subject": "G0045", "subject_name": "menuPass", "subject_country": "CN", "answer_group": "G0045", "chosen_group": "G0059", "card_key": "G0045|incident", "explanation": {"text": "Yanlış. Doğru cevap: menuPass.\nNeden menuPass:\n• Hedef (Japonya) ve hedef sektör (Havacılık ve uzay): ATT&CK açıklamasında geçiyor: “menuPass has targeted healthcare, defense, aerospace, finance, maritime, biotechnology, energy, and government sectors globally, with an emphasis on Japanese organizations.”\n• Etkinlik yılı (2006): ATT&CK açıklamasında geçiyor: “menuPass is a threat group that has been active since at least 2006.”\n• T1036.003 Rename Legitimate Utilities: menuPass için ATT&CK kaydında var. Türkçe dosyadaki not: Araç kullanımına dayalı tespiti atlatmak için certutil''in adını değiştirip sistemde başka bir konuma taşıdı.\n• T1074.002 Remote Data Staging: menuPass için ATT&CK kaydında var. Türkçe dosyadaki not: Verileri dışarı çıkarmadan önce uzak MSP sistemlerinde ya da başka kurban ağlarında topladı.\n• T1210 Exploitation of Remote Services: menuPass için ATT&CK kaydında var. Türkçe dosyadaki not: ZeroLogon açığını (CVE-2020-1472) istismar eden araçlar kullandı.\nSeçtiğin Magic Hound neden uymuyor:\n• ATT&CK kaydında T1036.003 Rename Legitimate Utilities, T1074.002 Remote Data Staging, T1210 Exploitation of Remote Services yok; ipuçlarının hepsine uymadığı için elenir.\nÖteki seçenekler:\n• Moses Staff: ATT&CK kaydında T1036.003 Rename Legitimate Utilities, T1074.002 Remote Data Staging, T1210 Exploitation of Remote Services yok; ipuçlarının hepsine uymadığı için elenir.\n• Scattered Spider: ATT&CK kaydında T1036.003 Rename Legitimate Utilities, T1210 Exploitation of Remote Services yok; ipuçlarının hepsine uymadığı için elenir.\nNot: Bir tekniğin kayıtta olmaması, düşmanın onu hiç kullanmadığını değil, bu kullanımın raporlanmadığını gösterir.\nKaynaklar: MITRE ATT&CK G0045 <https://attack.mitre.org/groups/G0045>; FireEye APT10 Sept 2018 <https://www.fireeye.com/blog/threat-research/2018/09/apt10-targeting-japanese-corporations-using-updated-ttps.html>; T1036.003 <https://attack.mitre.org/techniques/T1036/003>; PWC Cloud Hopper April 2017 <https://web.archive.org/web/20220224041316/https:/www.pwc.co.uk/cyber-security/pdf/cloud-hopper-report-final-v4.pdf>; Symantec Cicada November 2020 <https://symantec-enterprise-blogs.security.com/blogs/threat-intelligence/cicada-apt10-japan-espionage>; T1074.002 <https://attack.mitre.org/techniques/T1074/002>; T1210 <https://attack.mitre.org/techniques/T1210>; MITRE ATT&CK G1009 <https://attack.mitre.org/groups/G1009>; MITRE ATT&CK G1015 <https://attack.mitre.org/groups/G1015>; MITRE ATT&CK G0059 <https://attack.mitre.org/groups/G0059>", "answer_fits": ["Hedef (Japonya) ve hedef sektör (Havacılık ve uzay): ATT&CK açıklamasında geçiyor: “menuPass has targeted healthcare, defense, aerospace, finance, maritime, biotechnology, energy, and government sectors globally, with an emphasis on Japanese organizations.”", "Etkinlik yılı (2006): ATT&CK açıklamasında geçiyor: “menuPass is a threat group that has been active since at least 2006.”", "T1036.003 Rename Legitimate Utilities: menuPass için ATT&CK kaydında var. Türkçe dosyadaki not: Araç kullanımına dayalı tespiti atlatmak için certutil''in adını değiştirip sistemde başka bir konuma taşıdı.", "T1074.002 Remote Data Staging: menuPass için ATT&CK kaydında var. Türkçe dosyadaki not: Verileri dışarı çıkarmadan önce uzak MSP sistemlerinde ya da başka kurban ağlarında topladı.", "T1210 Exploitation of Remote Services: menuPass için ATT&CK kaydında var. Türkçe dosyadaki not: ZeroLogon açığını (CVE-2020-1472) istismar eden araçlar kullandı."], "chosen_ruled_out": ["ATT&CK kaydında T1036.003 Rename Legitimate Utilities, T1074.002 Remote Data Staging, T1210 Exploitation of Remote Services yok; ipuçlarının hepsine uymadığı için elenir."], "others": {"Moses Staff": ["ATT&CK kaydında T1036.003 Rename Legitimate Utilities, T1074.002 Remote Data Staging, T1210 Exploitation of Remote Services yok; ipuçlarının hepsine uymadığı için elenir."], "Scattered Spider": ["ATT&CK kaydında T1036.003 Rename Legitimate Utilities, T1210 Exploitation of Remote Services yok; ipuçlarının hepsine uymadığı için elenir."]}, "note": "Not: Bir tekniğin kayıtta olmaması, düşmanın onu hiç kullanmadığını değil, bu kullanımın raporlanmadığını gösterir.", "sources": [{"name": "MITRE ATT&CK G0045", "url": "https://attack.mitre.org/groups/G0045"}, {"name": "FireEye APT10 Sept 2018", "url": "https://www.fireeye.com/blog/threat-research/2018/09/apt10-targeting-japanese-corporations-using-updated-ttps.html"}, {"name": "T1036.003", "url": "https://attack.mitre.org/techniques/T1036/003"}, {"name": "PWC Cloud Hopper April 2017", "url": "https://web.archive.org/web/20220224041316/https:/www.pwc.co.uk/cyber-security/pdf/cloud-hopper-report-final-v4.pdf"}, {"name": "Symantec Cicada November 2020", "url": "https://symantec-enterprise-blogs.security.com/blogs/threat-intelligence/cicada-apt10-japan-espionage"}, {"name": "T1074.002", "url": "https://attack.mitre.org/techniques/T1074/002"}, {"name": "T1210", "url": "https://attack.mitre.org/techniques/T1210"}, {"name": "MITRE ATT&CK G1009", "url": "https://attack.mitre.org/groups/G1009"}, {"name": "MITRE ATT&CK G1015", "url": "https://attack.mitre.org/groups/G1015"}, {"name": "MITRE ATT&CK G0059", "url": "https://attack.mitre.org/groups/G0059"}]}, "intel_delta": -1, "origin": "practice", "mission_key": null}');
CREATE TABLE drill_cards (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    repertoire_id INTEGER NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
    player_id     INTEGER NOT NULL,
    fen           TEXT NOT NULL,
    expected_uci  TEXT NOT NULL,
    expected_san  TEXT,
    line_san      TEXT,
    line_uci      TEXT,
    ply           INTEGER,
    eco           TEXT,
    opening_name  TEXT,
    created_at    TEXT NOT NULL,
    reps          INTEGER DEFAULT 0,
    lapses        INTEGER DEFAULT 0,
    ease          REAL DEFAULT 2.5,
    interval_days REAL DEFAULT 0,
    due_at        TEXT,
    last_result   TEXT,
    times_shown   INTEGER DEFAULT 0,
    times_solved  INTEGER DEFAULT 0
, line_key TEXT);
CREATE TABLE games (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    source         TEXT NOT NULL,
    source_id      TEXT,
    played_at      TEXT,
    white          TEXT,
    black          TEXT,
    user_color     TEXT NOT NULL,
    result         TEXT,
    user_score     REAL,
    time_control   TEXT,
    base_sec       INTEGER,
    inc_sec        INTEGER,
    speed          TEXT,
    user_elo       INTEGER,
    opp_elo        INTEGER,
    eco            TEXT,
    opening_name   TEXT,
    opening_family TEXT,
    book_exit_ply  INTEGER,
    ply_count      INTEGER,
    accuracy       REAL,
    acpl           REAL,
    profile        TEXT,
    analyzed_at    TEXT,
    final_fen      TEXT,
    pgn            TEXT
, assisted INTEGER DEFAULT 0, critical_square TEXT, curve_small TEXT, start_fen TEXT, refined_plies INTEGER, hints_used INTEGER DEFAULT 0, live_id INTEGER, overtime_ply INTEGER, adversary_id TEXT);
CREATE TABLE live_games (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    updated_at  TEXT,
    user_color  TEXT NOT NULL,
    engine_elo  INTEGER,
    movetime_ms INTEGER,
    start_fen   TEXT,
    moves_uci   TEXT DEFAULT '',
    status      TEXT DEFAULT 'active',
    result      TEXT,
    mode        TEXT DEFAULT 'free',
    opening_goal TEXT,
    game_id     INTEGER REFERENCES games(id) ON DELETE SET NULL
, goal_uci TEXT, base_ms INTEGER, inc_ms INTEGER, white_ms INTEGER, black_ms INTEGER, turn_started TEXT, move_times TEXT, assisted INTEGER DEFAULT 0, hints TEXT, termination TEXT, forecast_pending TEXT, forecasts TEXT, forecast_line TEXT, intent TEXT, adherence TEXT, overtime_ply INTEGER, overtime_result TEXT, overtime_termination TEXT, adversary_id TEXT, style_balance REAL DEFAULT 0, campaign_mission TEXT, alarm TEXT, alarms TEXT);
INSERT INTO "live_games" VALUES(1,1,'2026-11-28T17:44:16+00:00','2026-11-28T17:44:16+00:00','white',900,300,NULL,'g1h3','finished','1-0','mission',NULL,NULL,NULL,600000,5000,664971,0,NULL,'[{"ms": 29, "clock": 664971}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G1041',0.0,'tr-01-g1041',NULL,NULL);
INSERT INTO "live_games" VALUES(2,1,'2026-11-28T17:44:16+00:00','2026-11-28T17:44:17+00:00','black',910,300,'rnbqkbnr/pppp1ppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','e2e4','finished','1-0','mission',NULL,NULL,NULL,600000,5000,604997,600000,NULL,'[{"ms": 3, "clock": 604997}]',1,'[]','Terk',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0055',0.0,'tr-02-g0055',NULL,NULL);
INSERT INTO "live_games" VALUES(3,1,'2026-11-28T17:44:17+00:00','2026-11-28T17:44:17+00:00','black',835,300,'rnbqkbnr/pppp1ppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','e2e4 g8e7','finished','0-1','mission',NULL,NULL,NULL,600000,5000,0,604997,NULL,'[{"ms": 1, "clock": 604999}, {"ms": 3, "clock": 604997}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0055',0.0,'tr-02-g0055',NULL,NULL);
INSERT INTO "live_games" VALUES(4,1,'2026-11-28T17:44:17+00:00','2026-11-28T17:44:17+00:00','black',930,300,'rnbqkbnr/pppp1ppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','g2g3 g8e7','finished','0-1','mission',NULL,NULL,NULL,600000,5000,0,604997,NULL,'[{"ms": 114, "clock": 604886}, {"ms": 3, "clock": 604997}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0052',0.0,'tr-03-g0052',NULL,NULL);
INSERT INTO "live_games" VALUES(5,1,'2026-11-28T17:44:17+00:00','2026-11-28T17:44:18+00:00','black',940,300,'rnbqkbnr/ppp1pppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','d2d4 g8h6','finished','0-1','mission',NULL,NULL,NULL,600000,5000,0,604996,NULL,'[{"ms": 117, "clock": 604883}, {"ms": 4, "clock": 604996}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0056',1.09,'tr-04-g0056',NULL,NULL);
INSERT INTO "live_games" VALUES(6,1,'2026-11-28T17:44:18+00:00','2026-11-28T17:44:18+00:00','black',950,300,'rnbqkbnr/pp1ppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','e2e4 g8h6','finished','0-1','mission',NULL,NULL,NULL,600000,5000,0,604997,NULL,'[{"ms": 114, "clock": 604886}, {"ms": 3, "clock": 604997}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G1009',1.93,'tr-05-g1009',NULL,NULL);
INSERT INTO "live_games" VALUES(7,1,'2026-11-28T17:44:18+00:00','2026-11-28T17:44:18+00:00','black',970,300,'rnbqkbnr/ppppppp1/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','e2e4 h8h7','finished','0-1','mission',NULL,NULL,NULL,600000,5000,0,604997,NULL,'[{"ms": 115, "clock": 604885}, {"ms": 3, "clock": 604997}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0038',0.71,'ae-01-g0038',NULL,NULL);
INSERT INTO "live_games" VALUES(8,1,'2026-11-28T17:44:18+00:00','2026-11-28T17:44:18+00:00','black',1000,300,'rnbqkbnr/pppppp1p/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','b1c3 g8h6','finished','0-1','mission',NULL,NULL,NULL,600000,5000,0,604997,NULL,'[{"ms": 2, "clock": 604998}, {"ms": 3, "clock": 604997}]',1,'[]','Süre bitti',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0017',0.0,'atfedilmemis-01-g0017',NULL,NULL);
INSERT INTO "live_games" VALUES(9,1,'2026-11-28T17:44:19+00:00','2026-11-28T17:44:19+00:00','white',980,300,'rnbqkbnr/p1pppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1','','active',NULL,'mission',NULL,NULL,NULL,600000,5000,600000,600000,'1795887859047','[]',1,'[]',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'G0038',0.0,'ae-02-g0038',NULL,NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
INSERT INTO "meta" VALUES('schema_version','7');
CREATE TABLE metric_snapshots (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id    INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at   TEXT NOT NULL,
    layer        TEXT NOT NULL,
    dimension    TEXT NOT NULL,
    score        REAL,
    samples      INTEGER,
    games        INTEGER,
    detail       TEXT
, filter_key TEXT DEFAULT '');
CREATE TABLE moves (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id              INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    player_id            INTEGER NOT NULL,
    ply                  INTEGER NOT NULL,
    color                TEXT NOT NULL,
    is_user              INTEGER NOT NULL,
    san                  TEXT,
    uci                  TEXT,
    fen_before           TEXT,
    fen_after            TEXT,
    cp_before            INTEGER,
    cp_after             INTEGER,
    wp_before            REAL,
    wp_after             REAL,
    wp_loss              REAL,
    cp_loss              INTEGER,
    class                TEXT,
    phase                TEXT,
    accuracy             REAL,
    best_uci             TEXT,
    best_san             TEXT,
    best_line            TEXT,
    is_book              INTEGER,
    is_critical          INTEGER,
    is_capture           INTEGER,
    is_check             INTEGER,
    see                  INTEGER,
    posture              TEXT,
    was_under_threat     INTEGER,
    created_threat       INTEGER,
    left_threat          INTEGER,
    multi_threat         INTEGER,
    material_diff        INTEGER,
    king_safety_own      REAL,
    king_safety_opp      REAL,
    attackers_on_opp_king INTEGER,
    clock_ms             INTEGER,
    time_spent_ms        INTEGER,
    motifs_missed        TEXT,
    motifs_allowed       TEXT,
    motifs_played        TEXT,
    skills               TEXT,
    comment              TEXT,
    puzzle_candidate     INTEGER
, cause TEXT, mate_before INTEGER, mate_after INTEGER, refutation_san TEXT, refutation_line TEXT, best_line_uci TEXT, in_book INTEGER, is_recapture INTEGER, sacrifice_loss INTEGER, depth INTEGER, king_safety_after REAL, hinted INTEGER DEFAULT 0, best_cp INTEGER, second_best_gap REAL, opening_name TEXT, overtime INTEGER DEFAULT 0);
CREATE TABLE path_progress (
    player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    lesson_key TEXT NOT NULL,
    learn      INTEGER DEFAULT 0,
    recall     INTEGER DEFAULT 0,
    recall_best INTEGER,
    apply      INTEGER DEFAULT 0,
    plan       INTEGER DEFAULT 0,
    updated_at TEXT,
    PRIMARY KEY (player_id, lesson_key)
);
CREATE TABLE players (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    name              TEXT NOT NULL UNIQUE,
    lichess_username  TEXT,
    chesscom_username TEXT,
    rating_estimate   INTEGER,
    created_at        TEXT NOT NULL
, slug TEXT, is_demo INTEGER DEFAULT 0, settings TEXT, last_active TEXT);
INSERT INTO "players" VALUES(1,'Eski Sefer',NULL,NULL,1500,'2026-11-28T17:44:16+00:00','eski-sefer',0,NULL,'2026-11-28T17:44:16+00:00');
CREATE TABLE puzzle_rejects (
    player_id INTEGER NOT NULL,
    game_id   INTEGER NOT NULL,
    ply       INTEGER NOT NULL,
    origin    TEXT NOT NULL,
    PRIMARY KEY (player_id, game_id, ply, origin)
);
CREATE TABLE puzzles (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id     INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    game_id       INTEGER REFERENCES games(id) ON DELETE SET NULL,
    ply           INTEGER,
    fen           TEXT NOT NULL,
    side_to_move  TEXT,
    solution_uci  TEXT NOT NULL,
    solution_san  TEXT,
    solution_line TEXT,
    theme         TEXT,
    theme_label   TEXT,
    skill         TEXT,
    difficulty    INTEGER DEFAULT 2,
    played_uci    TEXT,
    played_san    TEXT,
    cp_swing      INTEGER,
    origin        TEXT DEFAULT 'own_game',
    created_at    TEXT NOT NULL,
    reps          INTEGER DEFAULT 0,
    lapses        INTEGER DEFAULT 0,
    ease          REAL DEFAULT 2.5,
    interval_days REAL DEFAULT 0,
    due_at        TEXT,
    last_result   TEXT,
    times_shown   INTEGER DEFAULT 0,
    times_solved  INTEGER DEFAULT 0
, solution_line_uci TEXT, skills TEXT);
CREATE TABLE repertoires (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    color      TEXT NOT NULL,
    notes      TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE review_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL,
    kind        TEXT NOT NULL,
    item_id     INTEGER NOT NULL,
    reviewed_at TEXT NOT NULL,
    correct     INTEGER,
    ms_spent    INTEGER,
    skill       TEXT
);
CREATE TABLE tablebase_cache (
    fen        TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_games_unique
    ON games(player_id, source, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX idx_games_player ON games(player_id, played_at DESC);
CREATE INDEX idx_games_opening ON games(player_id, opening_family);
CREATE INDEX idx_moves_game ON moves(game_id, ply);
CREATE INDEX idx_moves_user ON moves(player_id, is_user);
CREATE INDEX idx_moves_class ON moves(player_id, is_user, class);
CREATE UNIQUE INDEX idx_puzzles_unique ON puzzles(player_id, fen, solution_uci);
CREATE INDEX idx_puzzles_due ON puzzles(player_id, due_at);
CREATE UNIQUE INDEX idx_drill_unique ON drill_cards(repertoire_id, fen, expected_uci);
CREATE INDEX idx_drill_due ON drill_cards(player_id, due_at);
CREATE INDEX idx_review_log ON review_log(player_id, kind, reviewed_at);
CREATE INDEX idx_campaign_ledger ON campaign_ledger(player_id, id);
CREATE INDEX idx_case_results ON case_results(player_id, id);
CREATE UNIQUE INDEX idx_players_slug ON players(slug);
CREATE INDEX idx_snapshots ON metric_snapshots(player_id, layer, filter_key, dimension, created_at);
CREATE INDEX idx_live_player ON live_games(player_id, status);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('players',1);
INSERT INTO "sqlite_sequence" VALUES('campaign_ledger',11);
INSERT INTO "sqlite_sequence" VALUES('live_games',9);
INSERT INTO "sqlite_sequence" VALUES('case_results',1);
COMMIT;
