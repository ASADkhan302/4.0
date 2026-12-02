using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace UniversityOfLakkiMarwatLMS.Desktop
{
    /// <summary>
    /// Native Disk-Backed SQLite Storage Engine (WAL + FTS5 + B-Tree Indexes)
    /// Stores all library records inside <ActiveLibraryFolder>\Library.ulmlib
    /// with unlimited hard-drive capacity, constant RAM footprint, and sub-5ms indexed lookups.
    /// Implements the exact `window.desktopAPI.db` contract consumed by UnlimitedStorageDriver.ts.
    /// </summary>
    public sealed class DatabaseService : IDisposable
    {
        public const string DatabaseFileName = "Library.ulmlib";
        private const int DefaultPageSize = 36;
        private const int MaxPageSize = 200;

        private static readonly HashSet<string> AllowedTables = new(StringComparer.OrdinalIgnoreCase)
        {
            "books",
            "borrowers",
            "portraits",
            "transactions",
            "placements",
            "fine_ledger"
        };

        private static readonly Dictionary<string, string> BookIndexColumns = new(StringComparer.OrdinalIgnoreCase)
        {
            ["id"] = "id",
            ["barcode"] = "barcode_norm",
            ["barcode_norm"] = "barcode_norm",
            ["accession_no"] = "accession_no",
            ["accession"] = "accession_no",
            ["accession_number"] = "accession_no",
            ["isbn"] = "isbn",
            ["serial_no"] = "serial_no",
            ["almari_id"] = "almari_id",
            ["status"] = "status"
        };

        private static readonly Dictionary<string, string> BorrowerIndexColumns = new(StringComparer.OrdinalIgnoreCase)
        {
            ["id"] = "id",
            ["barcode"] = "barcode_norm",
            ["barcode_norm"] = "barcode_norm",
            ["member_id"] = "barcode_norm",
            ["card_no"] = "barcode_norm",
            ["status"] = "status"
        };

        private static readonly Dictionary<string, string> TransactionIndexColumns = new(StringComparer.OrdinalIgnoreCase)
        {
            ["id"] = "id",
            ["book_id"] = "book_id",
            ["borrower_id"] = "borrower_id",
            ["status"] = "status"
        };

        private static readonly Dictionary<string, string> PlacementIndexColumns = new(StringComparer.OrdinalIgnoreCase)
        {
            ["id"] = "id",
            ["book_id"] = "book_id",
            ["almari_id"] = "almari_id",
            ["shelf_id"] = "shelf_id"
        };

        private static readonly Dictionary<string, string> FineLedgerIndexColumns = new(StringComparer.OrdinalIgnoreCase)
        {
            ["id"] = "id",
            ["borrower_id"] = "borrower_id",
            ["status"] = "status"
        };

        private static readonly Dictionary<string, string> PortraitIndexColumns = new(StringComparer.OrdinalIgnoreCase)
        {
            ["id"] = "id"
        };

        private static readonly JsonSerializerOptions JsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            WriteIndented = false
        };

        private readonly object _syncRoot = new();
        private SqliteConnection? _connection;
        private string _activeFolder = string.Empty;
        private string _dbPath = string.Empty;
        private bool _disposed;

        public string ActiveDatabasePath
        {
            get
            {
                lock (_syncRoot)
                {
                    return _dbPath;
                }
            }
        }

        public DatabaseService(string libraryFolderPath)
        {
            OpenOrCreate(libraryFolderPath);
        }

        public void OpenOrCreate(string libraryFolderPath)
        {
            lock (_syncRoot)
            {
                if (_disposed) throw new ObjectDisposedException(nameof(DatabaseService));

                CloseInternal();

                _activeFolder = Path.GetFullPath(libraryFolderPath);
                Directory.CreateDirectory(_activeFolder);
                _dbPath = Path.Combine(_activeFolder, DatabaseFileName);

                var builder = new SqliteConnectionStringBuilder
                {
                    DataSource = _dbPath,
                    Mode = SqliteOpenMode.ReadWriteCreate,
                    Cache = SqliteCacheMode.Shared,
                    Pooling = false
                };

                _connection = new SqliteConnection(builder.ToString());
                _connection.Open();

                ApplyPragmas(_connection);
                InitializeSchema(_connection);
                EnsureStatsRowExists(_connection);
            }
        }

        /// <summary>
        /// Flushes WAL into the primary Library.ulmlib file and releases OS file locks
        /// so the host can safely copy/migrate the database to another folder.
        /// </summary>
        public void CheckpointAndCloseForMigration()
        {
            lock (_syncRoot)
            {
                if (_connection != null)
                {
                    try
                    {
                        using var cmd = _connection.CreateCommand();
                        cmd.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
                        cmd.ExecuteNonQuery();
                    }
                    catch
                    {
                        // Ignore checkpoint failure during folder switch
                    }
                }
                CloseInternal();
                SqliteConnection.ClearAllPools();
            }
        }

        private void CloseInternal()
        {
            if (_connection != null)
            {
                try
                {
                    _connection.Close();
                    _connection.Dispose();
                }
                catch
                {
                    // Ignore dispose errors
                }
                _connection = null;
            }
        }

        private SqliteConnection RequireConnection()
        {
            if (_disposed) throw new ObjectDisposedException(nameof(DatabaseService));
            if (_connection == null)
            {
                OpenOrCreate(_activeFolder);
            }
            return _connection!;
        }

        private static void ApplyPragmas(SqliteConnection conn)
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;
                PRAGMA temp_store = MEMORY;
                PRAGMA cache_size = -64000;
                PRAGMA mmap_size = 268435456;
                PRAGMA busy_timeout = 5000;
                PRAGMA foreign_keys = ON;
            ";
            cmd.ExecuteNonQuery();
        }

        private static void InitializeSchema(SqliteConnection conn)
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                CREATE TABLE IF NOT EXISTS books (
                    id TEXT PRIMARY KEY,
                    barcode TEXT,
                    barcode_norm TEXT,
                    accession_no TEXT,
                    serial_no INTEGER DEFAULT 0,
                    title TEXT,
                    author TEXT,
                    isbn TEXT,
                    group_norm TEXT,
                    discipline_norm TEXT,
                    language_norm TEXT,
                    almari_id TEXT,
                    shelf_id TEXT,
                    status TEXT,
                    date_added TEXT,
                    updated_at TEXT,
                    raw_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_books_barcode_norm ON books(barcode_norm);
                CREATE INDEX IF NOT EXISTS idx_books_accession_no ON books(accession_no);
                CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn);
                CREATE INDEX IF NOT EXISTS idx_books_group_norm ON books(group_norm);
                CREATE INDEX IF NOT EXISTS idx_books_discipline_norm ON books(discipline_norm);
                CREATE INDEX IF NOT EXISTS idx_books_language_norm ON books(language_norm);
                CREATE INDEX IF NOT EXISTS idx_books_almari_id ON books(almari_id);
                CREATE INDEX IF NOT EXISTS idx_books_status ON books(status);
                CREATE INDEX IF NOT EXISTS idx_books_date_added ON books(date_added);
                CREATE INDEX IF NOT EXISTS idx_books_serial_no ON books(serial_no);

                CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
                    id UNINDEXED,
                    title,
                    author,
                    barcode,
                    accession_no,
                    isbn,
                    discipline,
                    language,
                    tokenize = 'unicode61'
                );

                CREATE TABLE IF NOT EXISTS borrowers (
                    id TEXT PRIMARY KEY,
                    barcode_norm TEXT,
                    name TEXT,
                    department TEXT,
                    status TEXT,
                    updated_at TEXT,
                    raw_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_borrowers_barcode_norm ON borrowers(barcode_norm);
                CREATE INDEX IF NOT EXISTS idx_borrowers_status ON borrowers(status);

                CREATE TABLE IF NOT EXISTS portraits (
                    id TEXT PRIMARY KEY,
                    data_url TEXT,
                    updated_at TEXT,
                    raw_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS transactions (
                    id TEXT PRIMARY KEY,
                    book_id TEXT,
                    borrower_id TEXT,
                    status TEXT,
                    due_date TEXT,
                    updated_at TEXT,
                    raw_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_transactions_book_id ON transactions(book_id);
                CREATE INDEX IF NOT EXISTS idx_transactions_borrower_id ON transactions(borrower_id);
                CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);

                CREATE TABLE IF NOT EXISTS placements (
                    id TEXT PRIMARY KEY,
                    book_id TEXT,
                    almari_id TEXT,
                    shelf_id TEXT,
                    updated_at TEXT,
                    raw_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_placements_book_id ON placements(book_id);
                CREATE INDEX IF NOT EXISTS idx_placements_almari_id ON placements(almari_id);

                CREATE TABLE IF NOT EXISTS fine_ledger (
                    id TEXT PRIMARY KEY,
                    borrower_id TEXT,
                    status TEXT,
                    updated_at TEXT,
                    raw_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_fine_ledger_borrower_id ON fine_ledger(borrower_id);
                CREATE INDEX IF NOT EXISTS idx_fine_ledger_status ON fine_ledger(status);

                CREATE TABLE IF NOT EXISTS stats_counters (
                    id TEXT PRIMARY KEY,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
            ";
            cmd.ExecuteNonQuery();
        }

        private static string ValidateTable(string table)
        {
            if (string.IsNullOrWhiteSpace(table))
                throw new ArgumentException("Table name is required.");
            string normalized = table.Trim().ToLowerInvariant();
            if (!AllowedTables.Contains(normalized))
                throw new ArgumentException($"Unsupported table: {table}");
            return normalized;
        }

        public object QueryPage(string table, JsonElement filters, JsonElement cursor)
        {
            string safeTable = ValidateTable(table);

            int limit = DefaultPageSize;
            int offset = 0;

            if (cursor.ValueKind == JsonValueKind.Object)
            {
                if (cursor.TryGetProperty("limit", out var limEl) && limEl.ValueKind == JsonValueKind.Number && limEl.TryGetInt32(out int parsedLimit))
                {
                    limit = Math.Clamp(parsedLimit, 1, MaxPageSize);
                }

                if (cursor.TryGetProperty("offset", out var offEl) && offEl.ValueKind == JsonValueKind.Number && offEl.TryGetInt32(out int parsedOffset))
                {
                    offset = Math.Max(0, parsedOffset);
                }
                else if (cursor.TryGetProperty("page", out var pageEl) && pageEl.ValueKind == JsonValueKind.Number && pageEl.TryGetInt32(out int parsedPage))
                {
                    offset = Math.Max(0, (Math.Max(1, parsedPage) - 1) * limit);
                }
            }

            lock (_syncRoot)
            {
                var conn = RequireConnection();
                if (safeTable == "books")
                {
                    return QueryBooksPageInternal(conn, filters, offset, limit);
                }
                return QueryGenericTablePageInternal(conn, safeTable, filters, offset, limit);
            }
        }

        private static object QueryBooksPageInternal(SqliteConnection conn, JsonElement filters, int offset, int limit)
        {
            var whereClauses = new List<string>();
            var parameters = new List<(string Name, object Value)>();

            string search = GetFilterString(filters, "search");
            string group = GetFilterString(filters, "group");
            string discipline = GetFilterString(filters, "discipline");
            string language = GetFilterString(filters, "language");
            string almariId = GetFilterString(filters, "almariId");
            string status = GetFilterString(filters, "status");
            string dateFrom = GetFilterString(filters, "dateFrom");
            string dateTo = GetFilterString(filters, "dateTo");
            string sortBy = GetFilterString(filters, "sortBy");

            bool useFts = false;
            if (!string.IsNullOrWhiteSpace(search))
            {
                string ftsQuery = BuildSafeFtsQuery(search);
                if (!string.IsNullOrEmpty(ftsQuery))
                {
                    useFts = true;
                    whereClauses.Add("(b.id IN (SELECT id FROM books_fts WHERE books_fts MATCH @fts) OR b.barcode_norm = @exactNorm OR b.accession_no = @exactUpper)");
                    parameters.Add(("@fts", ftsQuery));
                    parameters.Add(("@exactNorm", NormalizeKey(search)));
                    parameters.Add(("@exactUpper", search.Trim().ToUpperInvariant()));
                }
                else
                {
                    string likeVal = $"%{search.Trim().ToLowerInvariant()}%";
                    whereClauses.Add("(LOWER(COALESCE(b.title,'')) LIKE @searchLike OR LOWER(COALESCE(b.author,'')) LIKE @searchLike OR LOWER(COALESCE(b.barcode,'')) LIKE @searchLike OR LOWER(COALESCE(b.accession_no,'')) LIKE @searchLike)");
                    parameters.Add(("@searchLike", likeVal));
                }
            }

            if (!string.IsNullOrWhiteSpace(group) && !IsAllToken(group))
            {
                whereClauses.Add("b.group_norm = @group");
                parameters.Add(("@group", NormalizeKey(group)));
            }

            if (!string.IsNullOrWhiteSpace(discipline) && !IsAllToken(discipline))
            {
                whereClauses.Add("b.discipline_norm = @discipline");
                parameters.Add(("@discipline", NormalizeKey(discipline)));
            }

            if (!string.IsNullOrWhiteSpace(language) && !IsAllToken(language))
            {
                whereClauses.Add("b.language_norm = @language");
                parameters.Add(("@language", NormalizeKey(language)));
            }

            if (!string.IsNullOrWhiteSpace(almariId) && !IsAllToken(almariId))
            {
                whereClauses.Add("b.almari_id = @almariId");
                parameters.Add(("@almariId", almariId.Trim()));
            }

            if (!string.IsNullOrWhiteSpace(status) && !IsAllToken(status))
            {
                string normStatus = status.Trim().ToUpperInvariant();
                if (normStatus == "ISSUED" || normStatus == "CHECKED_OUT" || normStatus == "BORROWED")
                {
                    whereClauses.Add("b.status IN ('ISSUED','CHECKED_OUT','BORROWED')");
                }
                else
                {
                    whereClauses.Add("b.status = @status");
                    parameters.Add(("@status", normStatus));
                }
            }

            if (!string.IsNullOrWhiteSpace(dateFrom))
            {
                whereClauses.Add("b.date_added >= @dateFrom");
                parameters.Add(("@dateFrom", dateFrom.Trim()));
            }

            if (!string.IsNullOrWhiteSpace(dateTo))
            {
                whereClauses.Add("b.date_added <= @dateTo");
                parameters.Add(("@dateTo", dateTo.Trim() + "T23:59:59.999Z"));
            }

            string whereSql = whereClauses.Count > 0 ? "WHERE " + string.Join(" AND ", whereClauses) : string.Empty;
            string orderBySql = sortBy switch
            {
                "title_asc" => "ORDER BY LOWER(COALESCE(b.title,'')) ASC, b.id ASC",
                "title_desc" => "ORDER BY LOWER(COALESCE(b.title,'')) DESC, b.id DESC",
                "author_asc" => "ORDER BY LOWER(COALESCE(b.author,'')) ASC, b.id ASC",
                "serial_asc" => "ORDER BY b.serial_no ASC, b.id ASC",
                "serial_desc" => "ORDER BY b.serial_no DESC, b.id DESC",
                "oldest" => "ORDER BY b.date_added ASC, b.serial_no ASC",
                _ => "ORDER BY b.serial_no DESC, b.date_added DESC, b.id DESC"
            };

            long total;
            try
            {
                using var countCmd = conn.CreateCommand();
                countCmd.CommandText = $"SELECT COUNT(*) FROM books b {whereSql};";
                BindParameters(countCmd, parameters);
                total = Convert.ToInt64(countCmd.ExecuteScalar() ?? 0L);
            }
            catch when (useFts)
            {
                // Fallback safely to LIKE if user entered unusual FTS syntax
                return QueryBooksFallbackLike(conn, search, offset, limit);
            }

            var rows = new List<JsonElement>(limit);
            using (var pageCmd = conn.CreateCommand())
            {
                pageCmd.CommandText = $"SELECT b.raw_json FROM books b {whereSql} {orderBySql} LIMIT @limit OFFSET @offset;";
                BindParameters(pageCmd, parameters);
                pageCmd.Parameters.AddWithValue("@limit", limit);
                pageCmd.Parameters.AddWithValue("@offset", offset);

                using var reader = pageCmd.ExecuteReader();
                while (reader.Read())
                {
                    string raw = reader.GetString(0);
                    using var doc = JsonDocument.Parse(raw);
                    rows.Add(doc.RootElement.Clone());
                }
            }

            int? nextCursor = (offset + rows.Count) < total ? offset + rows.Count : null;
            return new
            {
                rows,
                total,
                nextCursor,
                hasMore = nextCursor.HasValue
            };
        }

        private static object QueryBooksFallbackLike(SqliteConnection conn, string search, int offset, int limit)
        {
            string likeVal = $"%{search.Trim().ToLowerInvariant()}%";
            long total;
            using (var countCmd = conn.CreateCommand())
            {
                countCmd.CommandText = @"
                    SELECT COUNT(*) FROM books
                    WHERE LOWER(COALESCE(title,'')) LIKE @q
                       OR LOWER(COALESCE(author,'')) LIKE @q
                       OR LOWER(COALESCE(barcode,'')) LIKE @q
                       OR LOWER(COALESCE(accession_no,'')) LIKE @q;
                ";
                countCmd.Parameters.AddWithValue("@q", likeVal);
                total = Convert.ToInt64(countCmd.ExecuteScalar() ?? 0L);
            }

            var rows = new List<JsonElement>(limit);
            using (var pageCmd = conn.CreateCommand())
            {
                pageCmd.CommandText = @"
                    SELECT raw_json FROM books
                    WHERE LOWER(COALESCE(title,'')) LIKE @q
                       OR LOWER(COALESCE(author,'')) LIKE @q
                       OR LOWER(COALESCE(barcode,'')) LIKE @q
                       OR LOWER(COALESCE(accession_no,'')) LIKE @q
                    ORDER BY serial_no DESC, id DESC
                    LIMIT @limit OFFSET @offset;
                ";
                pageCmd.Parameters.AddWithValue("@q", likeVal);
                pageCmd.Parameters.AddWithValue("@limit", limit);
                pageCmd.Parameters.AddWithValue("@offset", offset);

                using var reader = pageCmd.ExecuteReader();
                while (reader.Read())
                {
                    using var doc = JsonDocument.Parse(reader.GetString(0));
                    rows.Add(doc.RootElement.Clone());
                }
            }

            int? nextCursor = (offset + rows.Count) < total ? offset + rows.Count : null;
            return new
            {
                rows,
                total,
                nextCursor,
                hasMore = nextCursor.HasValue
            };
        }

        private static object QueryGenericTablePageInternal(SqliteConnection conn, string safeTable, JsonElement filters, int offset, int limit)
        {
            var whereClauses = new List<string>();
            var parameters = new List<(string Name, object Value)>();

            string status = GetFilterString(filters, "status");
            string borrowerId = GetFilterString(filters, "borrowerId");
            string bookId = GetFilterString(filters, "bookId");
            string almariId = GetFilterString(filters, "almariId");

            if (!string.IsNullOrWhiteSpace(status) && !IsAllToken(status) &&
                (safeTable == "borrowers" || safeTable == "transactions" || safeTable == "fine_ledger"))
            {
                whereClauses.Add("status = @status");
                parameters.Add(("@status", status.Trim().ToUpperInvariant()));
            }

            if (!string.IsNullOrWhiteSpace(borrowerId) &&
                (safeTable == "transactions" || safeTable == "fine_ledger"))
            {
                whereClauses.Add("borrower_id = @borrowerId");
                parameters.Add(("@borrowerId", borrowerId.Trim()));
            }

            if (!string.IsNullOrWhiteSpace(bookId) &&
                (safeTable == "transactions" || safeTable == "placements"))
            {
                whereClauses.Add("book_id = @bookId");
                parameters.Add(("@bookId", bookId.Trim()));
            }

            if (!string.IsNullOrWhiteSpace(almariId) && safeTable == "placements")
            {
                whereClauses.Add("almari_id = @almariId");
                parameters.Add(("@almariId", almariId.Trim()));
            }

            string whereSql = whereClauses.Count > 0 ? "WHERE " + string.Join(" AND ", whereClauses) : string.Empty;

            long total;
            using (var countCmd = conn.CreateCommand())
            {
                countCmd.CommandText = $"SELECT COUNT(*) FROM {safeTable} {whereSql};";
                BindParameters(countCmd, parameters);
                total = Convert.ToInt64(countCmd.ExecuteScalar() ?? 0L);
            }

            var rows = new List<JsonElement>(limit);
            using (var pageCmd = conn.CreateCommand())
            {
                pageCmd.CommandText = $"SELECT raw_json FROM {safeTable} {whereSql} ORDER BY updated_at DESC, id DESC LIMIT @limit OFFSET @offset;";
                BindParameters(pageCmd, parameters);
                pageCmd.Parameters.AddWithValue("@limit", limit);
                pageCmd.Parameters.AddWithValue("@offset", offset);

                using var reader = pageCmd.ExecuteReader();
                while (reader.Read())
                {
                    using var doc = JsonDocument.Parse(reader.GetString(0));
                    rows.Add(doc.RootElement.Clone());
                }
            }

            int? nextCursor = (offset + rows.Count) < total ? offset + rows.Count : null;
            return new
            {
                rows,
                total,
                nextCursor,
                hasMore = nextCursor.HasValue
            };
        }

        public JsonElement? GetByIndex(string table, string indexName, string value)
        {
            string safeTable = ValidateTable(table);
            if (string.IsNullOrWhiteSpace(value)) return null;

            string column = ResolveIndexColumn(safeTable, indexName);
            string lookupValue = column == "barcode_norm"
                ? NormalizeKey(value)
                : (column == "accession_no" || column == "isbn" ? value.Trim().ToUpperInvariant() : value.Trim());

            lock (_syncRoot)
            {
                var conn = RequireConnection();
                using var cmd = conn.CreateCommand();
                cmd.CommandText = $"SELECT raw_json FROM {safeTable} WHERE {column} = @val LIMIT 1;";
                cmd.Parameters.AddWithValue("@val", lookupValue);

                object? scalar = cmd.ExecuteScalar();
                if (scalar is string raw && !string.IsNullOrWhiteSpace(raw))
                {
                    using var doc = JsonDocument.Parse(raw);
                    return doc.RootElement.Clone();
                }

                // Secondary exact barcode / accession fallback when querying books by barcode
                if (safeTable == "books" && (column == "barcode_norm" || column == "accession_no"))
                {
                    using var altCmd = conn.CreateCommand();
                    altCmd.CommandText = @"
                        SELECT raw_json FROM books
                        WHERE barcode_norm = @norm OR accession_no = @upper OR isbn = @isbn
                        LIMIT 1;
                    ";
                    altCmd.Parameters.AddWithValue("@norm", NormalizeKey(value));
                    altCmd.Parameters.AddWithValue("@upper", value.Trim().ToUpperInvariant());
                    altCmd.Parameters.AddWithValue("@isbn", value.Trim().ToUpperInvariant().Replace("-", string.Empty).Replace(" ", string.Empty));
                    object? altScalar = altCmd.ExecuteScalar();
                    if (altScalar is string altRaw && !string.IsNullOrWhiteSpace(altRaw))
                    {
                        using var doc = JsonDocument.Parse(altRaw);
                        return doc.RootElement.Clone();
                    }
                }

                return null;
            }
        }

        public object UpsertBatch(string table, JsonElement records)
        {
            string safeTable = ValidateTable(table);
            if (records.ValueKind != JsonValueKind.Array || records.GetArrayLength() == 0)
            {
                return new { inserted = 0, updated = 0 };
            }

            int inserted = 0;
            int updated = 0;
            string nowIso = DateTime.UtcNow.ToString("O");

            lock (_syncRoot)
            {
                var conn = RequireConnection();
                using var tx = conn.BeginTransaction();

                using var existsCmd = conn.CreateCommand();
                existsCmd.Transaction = tx;
                existsCmd.CommandText = $"SELECT 1 FROM {safeTable} WHERE id = @id LIMIT 1;";
                var existsIdParam = existsCmd.Parameters.Add("@id", SqliteType.Text);

                if (safeTable == "books")
                {
                    UpsertBooksBatchInternal(conn, tx, existsCmd, existsIdParam, records, nowIso, ref inserted, ref updated);
                }
                else if (safeTable == "borrowers")
                {
                    UpsertBorrowersBatchInternal(conn, tx, existsCmd, existsIdParam, records, nowIso, ref inserted, ref updated);
                }
                else if (safeTable == "portraits")
                {
                    UpsertPortraitsBatchInternal(conn, tx, existsCmd, existsIdParam, records, nowIso, ref inserted, ref updated);
                }
                else if (safeTable == "transactions")
                {
                    UpsertTransactionsBatchInternal(conn, tx, existsCmd, existsIdParam, records, nowIso, ref inserted, ref updated);
                }
                else if (safeTable == "placements")
                {
                    UpsertPlacementsBatchInternal(conn, tx, existsCmd, existsIdParam, records, nowIso, ref inserted, ref updated);
                }
                else if (safeTable == "fine_ledger")
                {
                    UpsertFineLedgerBatchInternal(conn, tx, existsCmd, existsIdParam, records, nowIso, ref inserted, ref updated);
                }

                if (safeTable == "books" || safeTable == "borrowers" || safeTable == "transactions")
                {
                    RecomputeAndPersistStats(conn, tx);
                }

                tx.Commit();
            }

            return new { inserted, updated };
        }

        private static void UpsertBooksBatchInternal(
            SqliteConnection conn,
            SqliteTransaction tx,
            SqliteCommand existsCmd,
            SqliteParameter existsIdParam,
            JsonElement records,
            string nowIso,
            ref int inserted,
            ref int updated)
        {
            using var upsertCmd = conn.CreateCommand();
            upsertCmd.Transaction = tx;
            upsertCmd.CommandText = @"
                INSERT INTO books (
                    id, barcode, barcode_norm, accession_no, serial_no, title, author, isbn,
                    group_norm, discipline_norm, language_norm, almari_id, shelf_id,
                    status, date_added, updated_at, raw_json
                ) VALUES (
                    @id, @barcode, @barcode_norm, @accession_no, @serial_no, @title, @author, @isbn,
                    @group_norm, @discipline_norm, @language_norm, @almari_id, @shelf_id,
                    @status, @date_added, @updated_at, @raw_json
                )
                ON CONFLICT(id) DO UPDATE SET
                    barcode = excluded.barcode,
                    barcode_norm = excluded.barcode_norm,
                    accession_no = excluded.accession_no,
                    serial_no = excluded.serial_no,
                    title = excluded.title,
                    author = excluded.author,
                    isbn = excluded.isbn,
                    group_norm = excluded.group_norm,
                    discipline_norm = excluded.discipline_norm,
                    language_norm = excluded.language_norm,
                    almari_id = excluded.almari_id,
                    shelf_id = excluded.shelf_id,
                    status = excluded.status,
                    date_added = excluded.date_added,
                    updated_at = excluded.updated_at,
                    raw_json = excluded.raw_json;
            ";

            var pId = upsertCmd.Parameters.Add("@id", SqliteType.Text);
            var pBarcode = upsertCmd.Parameters.Add("@barcode", SqliteType.Text);
            var pBarcodeNorm = upsertCmd.Parameters.Add("@barcode_norm", SqliteType.Text);
            var pAccession = upsertCmd.Parameters.Add("@accession_no", SqliteType.Text);
            var pSerial = upsertCmd.Parameters.Add("@serial_no", SqliteType.Integer);
            var pTitle = upsertCmd.Parameters.Add("@title", SqliteType.Text);
            var pAuthor = upsertCmd.Parameters.Add("@author", SqliteType.Text);
            var pIsbn = upsertCmd.Parameters.Add("@isbn", SqliteType.Text);
            var pGroup = upsertCmd.Parameters.Add("@group_norm", SqliteType.Text);
            var pDiscipline = upsertCmd.Parameters.Add("@discipline_norm", SqliteType.Text);
            var pLanguage = upsertCmd.Parameters.Add("@language_norm", SqliteType.Text);
            var pAlmari = upsertCmd.Parameters.Add("@almari_id", SqliteType.Text);
            var pShelf = upsertCmd.Parameters.Add("@shelf_id", SqliteType.Text);
            var pStatus = upsertCmd.Parameters.Add("@status", SqliteType.Text);
            var pDateAdded = upsertCmd.Parameters.Add("@date_added", SqliteType.Text);
            var pUpdatedAt = upsertCmd.Parameters.Add("@updated_at", SqliteType.Text);
            var pRaw = upsertCmd.Parameters.Add("@raw_json", SqliteType.Text);

            using var delFtsCmd = conn.CreateCommand();
            delFtsCmd.Transaction = tx;
            delFtsCmd.CommandText = "DELETE FROM books_fts WHERE id = @id;";
            var pDelFtsId = delFtsCmd.Parameters.Add("@id", SqliteType.Text);

            using var insFtsCmd = conn.CreateCommand();
            insFtsCmd.Transaction = tx;
            insFtsCmd.CommandText = @"
                INSERT INTO books_fts (id, title, author, barcode, accession_no, isbn, discipline, language)
                VALUES (@id, @title, @author, @barcode, @accession_no, @isbn, @discipline, @language);
            ";
            var pFtsId = insFtsCmd.Parameters.Add("@id", SqliteType.Text);
            var pFtsTitle = insFtsCmd.Parameters.Add("@title", SqliteType.Text);
            var pFtsAuthor = insFtsCmd.Parameters.Add("@author", SqliteType.Text);
            var pFtsBarcode = insFtsCmd.Parameters.Add("@barcode", SqliteType.Text);
            var pFtsAcc = insFtsCmd.Parameters.Add("@accession_no", SqliteType.Text);
            var pFtsIsbn = insFtsCmd.Parameters.Add("@isbn", SqliteType.Text);
            var pFtsDisc = insFtsCmd.Parameters.Add("@discipline", SqliteType.Text);
            var pFtsLang = insFtsCmd.Parameters.Add("@language", SqliteType.Text);

            foreach (var item in records.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;

                string id = GetPropString(item, "id");
                string barcode = GetPropString(item, "barcode", "accession_no", "accessionNumber");
                string accession = GetPropString(item, "accession_no", "accessionNumber", "accession_number", "barcode");
                if (string.IsNullOrWhiteSpace(id))
                {
                    id = !string.IsNullOrWhiteSpace(barcode)
                        ? barcode
                        : (!string.IsNullOrWhiteSpace(accession) ? accession : Guid.NewGuid().ToString("N"));
                }

                string title = GetPropString(item, "title");
                string author = GetPropString(item, "author");
                string isbn = GetPropString(item, "isbn").ToUpperInvariant().Replace("-", string.Empty).Replace(" ", string.Empty);
                string group = GetPropString(item, "group", "group_name", "department", "discipline", "category");
                string discipline = GetPropString(item, "discipline", "category", "subject");
                string language = GetPropString(item, "language");
                if (string.IsNullOrWhiteSpace(language)) language = "English";
                string almariId = GetPropString(item, "almari_id", "almariId", "shelfLocation");
                string shelfId = GetPropString(item, "shelf_id", "shelfId");
                string status = NormalizeBookStatus(GetPropString(item, "status"), item);
                string dateAdded = GetPropString(item, "date_added", "date_of_entry", "dateOfEntry", "createdAt", "created_at");
                if (string.IsNullOrWhiteSpace(dateAdded)) dateAdded = nowIso;
                long serialNo = GetPropLong(item, "serial_no", "serialNo", "sr_no");

                existsIdParam.Value = id;
                bool alreadyExists = existsCmd.ExecuteScalar() != null;

                pId.Value = id;
                pBarcode.Value = barcode;
                pBarcodeNorm.Value = NormalizeKey(barcode);
                pAccession.Value = accession.ToUpperInvariant();
                pSerial.Value = serialNo;
                pTitle.Value = title;
                pAuthor.Value = author;
                pIsbn.Value = isbn;
                pGroup.Value = NormalizeKey(group);
                pDiscipline.Value = NormalizeKey(discipline);
                pLanguage.Value = NormalizeKey(language);
                pAlmari.Value = almariId;
                pShelf.Value = shelfId;
                pStatus.Value = status;
                pDateAdded.Value = dateAdded;
                pUpdatedAt.Value = nowIso;
                pRaw.Value = item.GetRawText();

                upsertCmd.ExecuteNonQuery();

                pDelFtsId.Value = id;
                delFtsCmd.ExecuteNonQuery();

                pFtsId.Value = id;
                pFtsTitle.Value = title;
                pFtsAuthor.Value = author;
                pFtsBarcode.Value = barcode;
                pFtsAcc.Value = accession;
                pFtsIsbn.Value = isbn;
                pFtsDisc.Value = discipline;
                pFtsLang.Value = language;
                insFtsCmd.ExecuteNonQuery();

                if (alreadyExists) updated++;
                else inserted++;
            }
        }

        private static void UpsertBorrowersBatchInternal(
            SqliteConnection conn,
            SqliteTransaction tx,
            SqliteCommand existsCmd,
            SqliteParameter existsIdParam,
            JsonElement records,
            string nowIso,
            ref int inserted,
            ref int updated)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO borrowers (id, barcode_norm, name, department, status, updated_at, raw_json)
                VALUES (@id, @barcode_norm, @name, @department, @status, @updated_at, @raw_json)
                ON CONFLICT(id) DO UPDATE SET
                    barcode_norm = excluded.barcode_norm,
                    name = excluded.name,
                    department = excluded.department,
                    status = excluded.status,
                    updated_at = excluded.updated_at,
                    raw_json = excluded.raw_json;
            ";

            var pId = cmd.Parameters.Add("@id", SqliteType.Text);
            var pBarcode = cmd.Parameters.Add("@barcode_norm", SqliteType.Text);
            var pName = cmd.Parameters.Add("@name", SqliteType.Text);
            var pDept = cmd.Parameters.Add("@department", SqliteType.Text);
            var pStatus = cmd.Parameters.Add("@status", SqliteType.Text);
            var pUpdated = cmd.Parameters.Add("@updated_at", SqliteType.Text);
            var pRaw = cmd.Parameters.Add("@raw_json", SqliteType.Text);

            foreach (var item in records.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                string id = GetPropString(item, "id", "member_id", "card_no", "barcode");
                if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");
                string code = GetPropString(item, "barcode", "member_id", "card_no", "id");

                existsIdParam.Value = id;
                bool exists = existsCmd.ExecuteScalar() != null;

                pId.Value = id;
                pBarcode.Value = NormalizeKey(code);
                pName.Value = GetPropString(item, "name", "full_name");
                pDept.Value = GetPropString(item, "department", "faculty");
                pStatus.Value = GetPropString(item, "status").ToUpperInvariant();
                pUpdated.Value = nowIso;
                pRaw.Value = item.GetRawText();
                cmd.ExecuteNonQuery();

                if (exists) updated++;
                else inserted++;
            }
        }

        private static void UpsertPortraitsBatchInternal(
            SqliteConnection conn,
            SqliteTransaction tx,
            SqliteCommand existsCmd,
            SqliteParameter existsIdParam,
            JsonElement records,
            string nowIso,
            ref int inserted,
            ref int updated)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO portraits (id, data_url, updated_at, raw_json)
                VALUES (@id, @data_url, @updated_at, @raw_json)
                ON CONFLICT(id) DO UPDATE SET
                    data_url = excluded.data_url,
                    updated_at = excluded.updated_at,
                    raw_json = excluded.raw_json;
            ";

            var pId = cmd.Parameters.Add("@id", SqliteType.Text);
            var pData = cmd.Parameters.Add("@data_url", SqliteType.Text);
            var pUpdated = cmd.Parameters.Add("@updated_at", SqliteType.Text);
            var pRaw = cmd.Parameters.Add("@raw_json", SqliteType.Text);

            foreach (var item in records.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                string id = GetPropString(item, "id");
                if (string.IsNullOrWhiteSpace(id)) continue;

                existsIdParam.Value = id;
                bool exists = existsCmd.ExecuteScalar() != null;

                pId.Value = id;
                pData.Value = GetPropString(item, "dataUrl", "data_url", "photo");
                pUpdated.Value = nowIso;
                pRaw.Value = item.GetRawText();
                cmd.ExecuteNonQuery();

                if (exists) updated++;
                else inserted++;
            }
        }

        private static void UpsertTransactionsBatchInternal(
            SqliteConnection conn,
            SqliteTransaction tx,
            SqliteCommand existsCmd,
            SqliteParameter existsIdParam,
            JsonElement records,
            string nowIso,
            ref int inserted,
            ref int updated)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO transactions (id, book_id, borrower_id, status, due_date, updated_at, raw_json)
                VALUES (@id, @book_id, @borrower_id, @status, @due_date, @updated_at, @raw_json)
                ON CONFLICT(id) DO UPDATE SET
                    book_id = excluded.book_id,
                    borrower_id = excluded.borrower_id,
                    status = excluded.status,
                    due_date = excluded.due_date,
                    updated_at = excluded.updated_at,
                    raw_json = excluded.raw_json;
            ";

            var pId = cmd.Parameters.Add("@id", SqliteType.Text);
            var pBookId = cmd.Parameters.Add("@book_id", SqliteType.Text);
            var pBorrowerId = cmd.Parameters.Add("@borrower_id", SqliteType.Text);
            var pStatus = cmd.Parameters.Add("@status", SqliteType.Text);
            var pDueDate = cmd.Parameters.Add("@due_date", SqliteType.Text);
            var pUpdated = cmd.Parameters.Add("@updated_at", SqliteType.Text);
            var pRaw = cmd.Parameters.Add("@raw_json", SqliteType.Text);

            foreach (var item in records.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                string id = GetPropString(item, "id");
                if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");

                existsIdParam.Value = id;
                bool exists = existsCmd.ExecuteScalar() != null;

                pId.Value = id;
                pBookId.Value = GetPropString(item, "book_id", "bookId");
                pBorrowerId.Value = GetPropString(item, "borrower_id", "borrowerId");
                pStatus.Value = GetPropString(item, "status").ToUpperInvariant();
                pDueDate.Value = GetPropString(item, "due_date", "dueDate");
                pUpdated.Value = nowIso;
                pRaw.Value = item.GetRawText();
                cmd.ExecuteNonQuery();

                if (exists) updated++;
                else inserted++;
            }
        }

        private static void UpsertPlacementsBatchInternal(
            SqliteConnection conn,
            SqliteTransaction tx,
            SqliteCommand existsCmd,
            SqliteParameter existsIdParam,
            JsonElement records,
            string nowIso,
            ref int inserted,
            ref int updated)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO placements (id, book_id, almari_id, shelf_id, updated_at, raw_json)
                VALUES (@id, @book_id, @almari_id, @shelf_id, @updated_at, @raw_json)
                ON CONFLICT(id) DO UPDATE SET
                    book_id = excluded.book_id,
                    almari_id = excluded.almari_id,
                    shelf_id = excluded.shelf_id,
                    updated_at = excluded.updated_at,
                    raw_json = excluded.raw_json;
            ";

            var pId = cmd.Parameters.Add("@id", SqliteType.Text);
            var pBookId = cmd.Parameters.Add("@book_id", SqliteType.Text);
            var pAlmari = cmd.Parameters.Add("@almari_id", SqliteType.Text);
            var pShelf = cmd.Parameters.Add("@shelf_id", SqliteType.Text);
            var pUpdated = cmd.Parameters.Add("@updated_at", SqliteType.Text);
            var pRaw = cmd.Parameters.Add("@raw_json", SqliteType.Text);

            foreach (var item in records.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                string id = GetPropString(item, "id", "book_id", "bookId");
                if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");

                existsIdParam.Value = id;
                bool exists = existsCmd.ExecuteScalar() != null;

                pId.Value = id;
                pBookId.Value = GetPropString(item, "book_id", "bookId", "id");
                pAlmari.Value = GetPropString(item, "almari_id", "almariId");
                pShelf.Value = GetPropString(item, "shelf_id", "shelfId");
                pUpdated.Value = nowIso;
                pRaw.Value = item.GetRawText();
                cmd.ExecuteNonQuery();

                if (exists) updated++;
                else inserted++;
            }
        }

        private static void UpsertFineLedgerBatchInternal(
            SqliteConnection conn,
            SqliteTransaction tx,
            SqliteCommand existsCmd,
            SqliteParameter existsIdParam,
            JsonElement records,
            string nowIso,
            ref int inserted,
            ref int updated)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO fine_ledger (id, borrower_id, status, updated_at, raw_json)
                VALUES (@id, @borrower_id, @status, @updated_at, @raw_json)
                ON CONFLICT(id) DO UPDATE SET
                    borrower_id = excluded.borrower_id,
                    status = excluded.status,
                    updated_at = excluded.updated_at,
                    raw_json = excluded.raw_json;
            ";

            var pId = cmd.Parameters.Add("@id", SqliteType.Text);
            var pBorrowerId = cmd.Parameters.Add("@borrower_id", SqliteType.Text);
            var pStatus = cmd.Parameters.Add("@status", SqliteType.Text);
            var pUpdated = cmd.Parameters.Add("@updated_at", SqliteType.Text);
            var pRaw = cmd.Parameters.Add("@raw_json", SqliteType.Text);

            foreach (var item in records.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                string id = GetPropString(item, "id");
                if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");

                existsIdParam.Value = id;
                bool exists = existsCmd.ExecuteScalar() != null;

                pId.Value = id;
                pBorrowerId.Value = GetPropString(item, "borrower_id", "borrowerId");
                pStatus.Value = GetPropString(item, "status").ToUpperInvariant();
                pUpdated.Value = nowIso;
                pRaw.Value = item.GetRawText();
                cmd.ExecuteNonQuery();

                if (exists) updated++;
                else inserted++;
            }
        }

        public object DeleteByIds(string table, IReadOnlyList<string> ids)
        {
            string safeTable = ValidateTable(table);
            if (ids == null || ids.Count == 0)
            {
                return new { deleted = 0 };
            }

            int deleted = 0;
            lock (_syncRoot)
            {
                var conn = RequireConnection();
                using var tx = conn.BeginTransaction();

                using var delCmd = conn.CreateCommand();
                delCmd.Transaction = tx;
                delCmd.CommandText = $"DELETE FROM {safeTable} WHERE id = @id;";
                var pId = delCmd.Parameters.Add("@id", SqliteType.Text);

                SqliteCommand? delFtsCmd = null;
                SqliteParameter? pFtsId = null;
                if (safeTable == "books")
                {
                    delFtsCmd = conn.CreateCommand();
                    delFtsCmd.Transaction = tx;
                    delFtsCmd.CommandText = "DELETE FROM books_fts WHERE id = @id;";
                    pFtsId = delFtsCmd.Parameters.Add("@id", SqliteType.Text);
                }

                try
                {
                    foreach (string rawId in ids)
                    {
                        if (string.IsNullOrWhiteSpace(rawId)) continue;
                        string id = rawId.Trim();
                        pId.Value = id;
                        deleted += delCmd.ExecuteNonQuery();

                        if (delFtsCmd != null && pFtsId != null)
                        {
                            pFtsId.Value = id;
                            delFtsCmd.ExecuteNonQuery();
                        }
                    }
                }
                finally
                {
                    delFtsCmd?.Dispose();
                }

                if (safeTable == "books" || safeTable == "borrowers" || safeTable == "transactions")
                {
                    RecomputeAndPersistStats(conn, tx);
                }

                tx.Commit();
            }

            return new { deleted };
        }

        public JsonElement GetStats()
        {
            lock (_syncRoot)
            {
                var conn = RequireConnection();
                using var cmd = conn.CreateCommand();
                cmd.CommandText = "SELECT payload_json FROM stats_counters WHERE id = 'global' LIMIT 1;";
                object? scalar = cmd.ExecuteScalar();
                if (scalar is string json && !string.IsNullOrWhiteSpace(json))
                {
                    using var doc = JsonDocument.Parse(json);
                    if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                        doc.RootElement.TryGetProperty("totalVolumes", out _) &&
                        doc.RootElement.TryGetProperty("distinctTitles", out _))
                    {
                        return doc.RootElement.Clone();
                    }
                }

                using var tx = conn.BeginTransaction();
                string rebuilt = RecomputeAndPersistStats(conn, tx);
                tx.Commit();
                using var rebuiltDoc = JsonDocument.Parse(rebuilt);
                return rebuiltDoc.RootElement.Clone();
            }
        }

        public object WipeAll()
        {
            lock (_syncRoot)
            {
                var conn = RequireConnection();
                using (var tx = conn.BeginTransaction())
                {
                    using var cmd = conn.CreateCommand();
                    cmd.Transaction = tx;
                    cmd.CommandText = @"
                        DELETE FROM books;
                        DELETE FROM books_fts;
                        DELETE FROM borrowers;
                        DELETE FROM portraits;
                        DELETE FROM transactions;
                        DELETE FROM placements;
                        DELETE FROM fine_ledger;
                    ";
                    cmd.ExecuteNonQuery();

                    PersistEmptyStats(conn, tx);
                    tx.Commit();
                }

                using (var chk = conn.CreateCommand())
                {
                    chk.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
                    chk.ExecuteNonQuery();
                }
            }

            return new { ok = true };
        }

        private static void EnsureStatsRowExists(SqliteConnection conn)
        {
            using var check = conn.CreateCommand();
            check.CommandText = "SELECT 1 FROM stats_counters WHERE id = 'global' LIMIT 1;";
            if (check.ExecuteScalar() != null) return;

            using var tx = conn.BeginTransaction();
            RecomputeAndPersistStats(conn, tx);
            tx.Commit();
        }

        private static void PersistEmptyStats(SqliteConnection conn, SqliteTransaction tx)
        {
            string nowIso = DateTime.UtcNow.ToString("O");
            var empty = new
            {
                totalBooks = 0L,
                totalVolumes = 0L,
                distinctTitles = 0L,
                availableBooks = 0L,
                issuedBooks = 0L,
                totalBorrowers = 0L,
                activeLoans = 0L,
                overdueLoans = 0L,
                byGroup = new Dictionary<string, long>(),
                byDiscipline = new Dictionary<string, long>(),
                byLanguage = new Dictionary<string, long>(),
                byMonth = new Dictionary<string, long>(),
                updatedAt = nowIso
            };
            string json = JsonSerializer.Serialize(empty, JsonOptions);

            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO stats_counters (id, payload_json, updated_at)
                VALUES ('global', @payload, @updated_at)
                ON CONFLICT(id) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at;
            ";
            cmd.Parameters.AddWithValue("@payload", json);
            cmd.Parameters.AddWithValue("@updated_at", nowIso);
            cmd.ExecuteNonQuery();
        }

        private static string RecomputeAndPersistStats(SqliteConnection conn, SqliteTransaction tx)
        {
            long totalBooks = ScalarLong(conn, tx, "SELECT COUNT(*) FROM books;");
            long totalVolumes = totalBooks;
            try
            {
                long computedVolumes = ScalarLong(
                    conn,
                    tx,
                    @"SELECT COALESCE(SUM(
                        CASE
                            WHEN CAST(COALESCE(
                                json_extract(raw_json, '$.copies'),
                                json_extract(raw_json, '$.total_quantity'),
                                json_extract(raw_json, '$.total_copies'),
                                json_extract(raw_json, '$.quantity'),
                                1
                            ) AS INTEGER) > 0
                            THEN CAST(COALESCE(
                                json_extract(raw_json, '$.copies'),
                                json_extract(raw_json, '$.total_quantity'),
                                json_extract(raw_json, '$.total_copies'),
                                json_extract(raw_json, '$.quantity'),
                                1
                            ) AS INTEGER)
                            ELSE 1
                        END
                    ), 0) FROM books;"
                );
                totalVolumes = computedVolumes > 0 ? computedVolumes : totalBooks;
            }
            catch
            {
                totalVolumes = totalBooks;
            }

            long distinctTitles = totalBooks;
            try
            {
                long computedDistinct = ScalarLong(
                    conn,
                    tx,
                    "SELECT COUNT(DISTINCT LOWER(TRIM(title))) FROM books WHERE TRIM(COALESCE(title, '')) <> '';"
                );
                distinctTitles = computedDistinct > 0 ? computedDistinct : totalBooks;
            }
            catch
            {
                distinctTitles = totalBooks;
            }

            long issuedBooks = ScalarLong(conn, tx, "SELECT COUNT(*) FROM books WHERE status IN ('ISSUED','CHECKED_OUT','BORROWED');");
            long availableBooks = Math.Max(0, totalBooks - issuedBooks);
            long totalBorrowers = ScalarLong(conn, tx, "SELECT COUNT(*) FROM borrowers;");
            long activeLoans = ScalarLong(conn, tx, "SELECT COUNT(*) FROM transactions WHERE status IN ('ACTIVE','ISSUED','OVERDUE');");
            string todayIso = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            long overdueLoans = ScalarLong(
                conn,
                tx,
                "SELECT COUNT(*) FROM transactions WHERE status = 'OVERDUE' OR (status IN ('ACTIVE','ISSUED') AND due_date <> '' AND SUBSTR(due_date, 1, 10) < @today);",
                ("@today", todayIso)
            );

            var byGroup = GroupCountMap(conn, tx, "SELECT COALESCE(NULLIF(group_norm, ''), 'general') AS k, COUNT(*) FROM books GROUP BY k;");
            var byDiscipline = GroupCountMap(conn, tx, "SELECT COALESCE(NULLIF(discipline_norm, ''), 'general') AS k, COUNT(*) FROM books GROUP BY k;");
            var byLanguage = GroupCountMap(conn, tx, "SELECT COALESCE(NULLIF(language_norm, ''), 'english') AS k, COUNT(*) FROM books GROUP BY k;");
            var byMonth = GroupCountMap(conn, tx, "SELECT SUBSTR(COALESCE(date_added, ''), 1, 7) AS k, COUNT(*) FROM books WHERE LENGTH(COALESCE(date_added, '')) >= 7 GROUP BY k;");

            string nowIso = DateTime.UtcNow.ToString("O");
            var statsObj = new
            {
                totalBooks,
                totalVolumes,
                distinctTitles,
                availableBooks,
                issuedBooks,
                totalBorrowers,
                activeLoans,
                overdueLoans,
                byGroup,
                byDiscipline,
                byLanguage,
                byMonth,
                updatedAt = nowIso
            };

            string json = JsonSerializer.Serialize(statsObj, JsonOptions);
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"
                INSERT INTO stats_counters (id, payload_json, updated_at)
                VALUES ('global', @payload, @updated_at)
                ON CONFLICT(id) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at;
            ";
            cmd.Parameters.AddWithValue("@payload", json);
            cmd.Parameters.AddWithValue("@updated_at", nowIso);
            cmd.ExecuteNonQuery();

            return json;
        }

        private static long ScalarLong(SqliteConnection conn, SqliteTransaction tx, string sql, params (string Name, object Value)[] extraParams)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = sql;
            foreach (var (name, val) in extraParams)
            {
                cmd.Parameters.AddWithValue(name, val);
            }
            return Convert.ToInt64(cmd.ExecuteScalar() ?? 0L);
        }

        private static Dictionary<string, long> GroupCountMap(SqliteConnection conn, SqliteTransaction tx, string sql)
        {
            var result = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = sql;
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                string key = reader.IsDBNull(0) ? string.Empty : reader.GetString(0);
                if (string.IsNullOrWhiteSpace(key)) continue;
                result[key] = reader.GetInt64(1);
            }
            return result;
        }

        private static string ResolveIndexColumn(string safeTable, string indexName)
        {
            string key = string.IsNullOrWhiteSpace(indexName) ? "id" : indexName.Trim();
            var map = safeTable switch
            {
                "books" => BookIndexColumns,
                "borrowers" => BorrowerIndexColumns,
                "transactions" => TransactionIndexColumns,
                "placements" => PlacementIndexColumns,
                "fine_ledger" => FineLedgerIndexColumns,
                "portraits" => PortraitIndexColumns,
                _ => PortraitIndexColumns
            };

            return map.TryGetValue(key, out string? col) ? col : "id";
        }

        private static void BindParameters(SqliteCommand cmd, List<(string Name, object Value)> parameters)
        {
            foreach (var (name, val) in parameters)
            {
                cmd.Parameters.AddWithValue(name, val);
            }
        }

        private static string BuildSafeFtsQuery(string raw)
        {
            var tokens = raw
                .Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(t => new string(t.Where(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_').ToArray()))
                .Where(t => t.Length >= 2)
                .Take(6)
                .Select(t => $"\"{t.Replace("\"", "\"\"")}\"*")
                .ToList();

            return tokens.Count > 0 ? string.Join(" AND ", tokens) : string.Empty;
        }

        private static bool IsAllToken(string val)
        {
            string trimmed = val.Trim();
            return string.Equals(trimmed, "all", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(trimmed, "all disciplines", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(trimmed, "all languages", StringComparison.OrdinalIgnoreCase);
        }

        private static string NormalizeKey(string value)
        {
            return string.IsNullOrWhiteSpace(value)
                ? string.Empty
                : value.Trim().ToLowerInvariant();
        }

        private static string NormalizeBookStatus(string rawStatus, JsonElement item)
        {
            if (!string.IsNullOrWhiteSpace(rawStatus))
            {
                string upper = rawStatus.Trim().ToUpperInvariant();
                if (upper == "CHECKED OUT" || upper == "CHECKED_OUT" || upper == "BORROWED" || upper == "ISSUED")
                {
                    return "ISSUED";
                }
                return upper;
            }

            if (item.TryGetProperty("available_copies", out var availEl) &&
                availEl.ValueKind == JsonValueKind.Number &&
                availEl.TryGetInt32(out int avail) &&
                avail <= 0)
            {
                return "ISSUED";
            }

            return "AVAILABLE";
        }

        private static string GetFilterString(JsonElement filters, string name)
        {
            if (filters.ValueKind != JsonValueKind.Object) return string.Empty;
            if (filters.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String)
            {
                return el.GetString() ?? string.Empty;
            }
            return string.Empty;
        }

        private static string GetPropString(JsonElement obj, params string[] names)
        {
            foreach (string name in names)
            {
                if (obj.TryGetProperty(name, out var el))
                {
                    if (el.ValueKind == JsonValueKind.String)
                    {
                        string val = el.GetString() ?? string.Empty;
                        if (!string.IsNullOrWhiteSpace(val)) return val.Trim();
                    }
                    else if (el.ValueKind == JsonValueKind.Number)
                    {
                        return el.GetRawText();
                    }
                }
            }
            return string.Empty;
        }

        private static long GetPropLong(JsonElement obj, params string[] names)
        {
            foreach (string name in names)
            {
                if (obj.TryGetProperty(name, out var el))
                {
                    if (el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out long n))
                    {
                        return n;
                    }
                    if (el.ValueKind == JsonValueKind.String && long.TryParse(el.GetString(), out long parsed))
                    {
                        return parsed;
                    }
                }
            }
            return 0;
        }

        public void Dispose()
        {
            lock (_syncRoot)
            {
                if (_disposed) return;
                _disposed = true;
                CloseInternal();
                SqliteConnection.ClearAllPools();
            }
        }
    }
}
