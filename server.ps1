param(
    [int]$Port = 8787,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PublicDir = Join-Path $RootDir "public"
$BooksDir = Join-Path $RootDir "data\books"

if (-not (Test-Path $BooksDir)) {
    New-Item -ItemType Directory -Force -Path $BooksDir | Out-Null
}

$ServerSource = @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

public class FlipZServer
{
    private readonly string _rootDir;
    private readonly string _publicDir;
    private readonly string _booksDir;
    private readonly string _tmpDir;
    private readonly string _converterScript;
    private readonly int _port;
    private TcpListener _listener;
    private volatile bool _running;

    private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" },
        { ".htm", "text/html; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" },
        { ".js", "application/javascript; charset=utf-8" },
        { ".mjs", "application/javascript; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" },
        { ".webmanifest", "application/manifest+json; charset=utf-8" },
        { ".svg", "image/svg+xml" },
        { ".png", "image/png" },
        { ".jpg", "image/jpeg" },
        { ".jpeg", "image/jpeg" },
        { ".webp", "image/webp" },
        { ".ico", "image/x-icon" },
        { ".woff2", "font/woff2" },
        { ".pdf", "application/pdf" }
    };

    public FlipZServer(string publicDir, string booksDir, int port)
    {
        _publicDir = Path.GetFullPath(publicDir);
        _booksDir = Path.GetFullPath(booksDir);
        _rootDir = Path.GetDirectoryName(_publicDir);
        _tmpDir = Path.Combine(Path.GetDirectoryName(_booksDir), "tmp");
        _converterScript = Path.Combine(_rootDir, "convert-office.ps1");
        _port = port;
        Directory.CreateDirectory(_booksDir);
        Directory.CreateDirectory(_tmpDir);
    }

    public static Dictionary<string, bool> GetConverterCapabilities()
    {
        bool hasWord = false;
        bool hasPpt = false;
        bool hasLo = false;
        try { hasWord = Type.GetTypeFromProgID("Word.Application") != null; } catch { }
        try { hasPpt = Type.GetTypeFromProgID("PowerPoint.Application") != null; } catch { }
        try
        {
            hasLo = File.Exists(@"C:\Program Files\LibreOffice\program\soffice.exe") ||
                    File.Exists(@"C:\Program Files (x86)\LibreOffice\program\soffice.exe");
        }
        catch { }

        return new Dictionary<string, bool>
        {
            { "word", hasWord || hasLo },
            { "powerpoint", hasPpt || hasLo },
            { "libreoffice", hasLo }
        };
    }

    public static List<string> GetLanIPv4Addresses()
    {
        var preferred = new List<string>();
        var others = new List<string>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                    ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;

                string desc = (ni.Description ?? "").ToLowerInvariant();
                bool isVirtual = desc.Contains("virtual") || desc.Contains("vmware") ||
                                 desc.Contains("hyper-v") || desc.Contains("vethernet") ||
                                 desc.Contains("loopback") || desc.Contains("tailscale") ||
                                 desc.Contains("wsl");

                var props = ni.GetIPProperties();
                bool hasGateway = props.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork);

                foreach (var ua in props.UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    string ip = ua.Address.ToString();
                    if (ip.StartsWith("127.") || ip.StartsWith("169.254.")) continue;

                    if (!isVirtual && hasGateway)
                        preferred.Add(ip);
                    else if (!isVirtual)
                        others.Add(ip);
                }
            }
        }
        catch { }

        preferred.AddRange(others);
        return preferred.Distinct().ToList();
    }

    public void Start()
    {
        try
        {
            _listener = new TcpListener(IPAddress.Any, _port);
            _listener.Start();
        }
        catch (SocketException)
        {
            _listener = new TcpListener(IPAddress.Loopback, _port);
            _listener.Start();
        }
        _running = true;

        while (_running)
        {
            try
            {
                var client = _listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
            }
            catch (SocketException)
            {
                if (!_running) break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
        }
    }

    public void StartBackground()
    {
        var t = new Thread(Start);
        t.IsBackground = true;
        t.Start();
    }

    public void Stop()
    {
        _running = false;
        try { if (_listener != null) _listener.Stop(); } catch { }
    }

    private JavaScriptSerializer CreateSerializer()
    {
        return new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    }

    private void HandleClient(TcpClient client)
    {
        using (client)
        {
            client.ReceiveTimeout = 150000;
            client.SendTimeout = 150000;
            try
            {
                using (var stream = client.GetStream())
                {
                    // Read request headers up to \r\n\r\n
                    var headerBuf = new MemoryStream();
                    byte[] tmp = new byte[8192];
                    int headerEnd = -1;
                    byte[] leftover = null;

                    while (headerEnd < 0 && headerBuf.Length < 65536)
                    {
                        int read = stream.Read(tmp, 0, tmp.Length);
                        if (read <= 0) return;
                        headerBuf.Write(tmp, 0, read);
                        byte[] arr = headerBuf.ToArray();
                        headerEnd = FindHeaderEnd(arr);
                        if (headerEnd >= 0)
                        {
                            int bodyStart = headerEnd + 4;
                            if (arr.Length > bodyStart)
                            {
                                leftover = new byte[arr.Length - bodyStart];
                                Buffer.BlockCopy(arr, bodyStart, leftover, 0, leftover.Length);
                            }
                            headerBuf = new MemoryStream(arr, 0, headerEnd);
                        }
                    }

                    if (headerEnd < 0)
                    {
                        SendText(stream, 400, "Bad Request", "Invalid HTTP headers");
                        return;
                    }

                    string headerText = Encoding.ASCII.GetString(headerBuf.ToArray());
                    string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
                    if (lines.Length == 0) return;

                    string[] reqParts = lines[0].Split(' ');
                    if (reqParts.Length < 2) return;

                    string method = reqParts[0].ToUpperInvariant();
                    string rawTarget = reqParts[1];
                    string path = rawTarget;
                    int qIdx = path.IndexOf('?');
                    if (qIdx >= 0) path = path.Substring(0, qIdx);
                    path = Uri.UnescapeDataString(path);

                    var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 1; i < lines.Length; i++)
                    {
                        int colon = lines[i].IndexOf(':');
                        if (colon > 0)
                        {
                            string k = lines[i].Substring(0, colon).Trim();
                            string v = lines[i].Substring(colon + 1).Trim();
                            headers[k] = v;
                        }
                    }

                    if (headers.ContainsKey("Expect") &&
                        headers["Expect"].IndexOf("100-continue", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
                        stream.Write(cont, 0, cont.Length);
                    }

                    byte[] bodyBytes = new byte[0];
                    if (headers.ContainsKey("Content-Length"))
                    {
                        long contentLength;
                        if (long.TryParse(headers["Content-Length"], out contentLength) && contentLength > 0)
                        {
                            if (contentLength > 200L * 1024L * 1024L)
                            {
                                SendJson(stream, 413, "{\"error\":\"File too large (max 200MB)\"}");
                                return;
                            }
                            bodyBytes = new byte[contentLength];
                            int offset = 0;
                            if (leftover != null)
                            {
                                int toCopy = Math.Min(leftover.Length, (int)contentLength);
                                Buffer.BlockCopy(leftover, 0, bodyBytes, 0, toCopy);
                                offset = toCopy;
                            }
                            while (offset < contentLength)
                            {
                                int r = stream.Read(bodyBytes, offset, (int)contentLength - offset);
                                if (r <= 0) break;
                                offset += r;
                            }
                        }
                    }

                    RouteRequest(stream, method, path, headers, bodyBytes);
                }
            }
            catch
            {
                // Ignore broken client sockets
            }
        }
    }

    private static int FindHeaderEnd(byte[] data)
    {
        for (int i = 0; i <= data.Length - 4; i++)
        {
            if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                return i;
        }
        return -1;
    }

    private void RouteRequest(NetworkStream stream, string method, string path, Dictionary<string, string> headers, byte[] body)
    {
        if (method == "OPTIONS")
        {
            SendResponse(stream, 204, "No Content", "text/plain", new byte[0], null);
            return;
        }

        if (method == "GET" && path == "/api/info")
        {
            var ips = GetLanIPv4Addresses();
            string primaryIp = ips.Count > 0 ? ips[0] : "127.0.0.1";
            var info = new Dictionary<string, object>
            {
                { "status", "ok" },
                { "port", _port },
                { "lanIp", primaryIp },
                { "lanUrl", "http://" + primaryIp + ":" + _port },
                { "localUrl", "http://localhost:" + _port },
                { "allIps", ips },
                { "converters", GetConverterCapabilities() }
            };
            SendJson(stream, 200, CreateSerializer().Serialize(info));
            return;
        }

        if (method == "POST" && path == "/api/convert")
        {
            HandleOfficeConvert(stream, headers, body);
            return;
        }

        if (method == "GET" && path == "/api/books")
        {
            var list = new List<Dictionary<string, object>>();
            var ser = CreateSerializer();
            if (Directory.Exists(_booksDir))
            {
                foreach (var dir in Directory.GetDirectories(_booksDir))
                {
                    string metaFile = Path.Combine(dir, "meta.json");
                    if (!File.Exists(metaFile)) continue;
                    try
                    {
                        string json = File.ReadAllText(metaFile, Encoding.UTF8);
                        var meta = ser.Deserialize<Dictionary<string, object>>(json);
                        if (meta != null) list.Add(meta);
                    }
                    catch { }
                }
            }
            list.Sort((a, b) =>
            {
                string ta = a.ContainsKey("createdAt") ? Convert.ToString(a["createdAt"]) : "";
                string tb = b.ContainsKey("createdAt") ? Convert.ToString(b["createdAt"]) : "";
                return string.Compare(tb, ta, StringComparison.Ordinal);
            });
            SendJson(stream, 200, ser.Serialize(new Dictionary<string, object> { { "books", list } }));
            return;
        }

        if (method == "POST" && path == "/api/books")
        {
            try
            {
                var ser = CreateSerializer();
                string json = Encoding.UTF8.GetString(body);
                var payload = ser.Deserialize<Dictionary<string, object>>(json);
                if (payload == null || !payload.ContainsKey("html"))
                {
                    SendJson(stream, 400, "{\"error\":\"Missing book HTML payload\"}");
                    return;
                }

                string rawId = payload.ContainsKey("id") ? Convert.ToString(payload["id"]) : "";
                string safeId = SanitizeId(rawId);
                if (string.IsNullOrEmpty(safeId))
                    safeId = Guid.NewGuid().ToString("N").Substring(0, 10);

                string title = payload.ContainsKey("title") ? Convert.ToString(payload["title"]) : "Untitled Flipbook";
                if (string.IsNullOrWhiteSpace(title)) title = "Untitled Flipbook";
                int pageCount = payload.ContainsKey("pageCount") ? Convert.ToInt32(payload["pageCount"]) : 0;
                string coverDataUrl = payload.ContainsKey("coverDataUrl") ? Convert.ToString(payload["coverDataUrl"]) : "";
                string html = Convert.ToString(payload["html"]);

                string bookDir = Path.Combine(_booksDir, safeId);
                Directory.CreateDirectory(bookDir);

                var utf8NoBom = new UTF8Encoding(false);
                string htmlPath = Path.Combine(bookDir, "index.html");
                File.WriteAllText(htmlPath, html, utf8NoBom);
                long sizeBytes = new FileInfo(htmlPath).Length;

                var meta = new Dictionary<string, object>
                {
                    { "id", safeId },
                    { "title", title },
                    { "pageCount", pageCount },
                    { "sizeBytes", sizeBytes },
                    { "createdAt", DateTime.UtcNow.ToString("o") },
                    { "coverDataUrl", coverDataUrl },
                    { "bookPath", "/book/" + safeId },
                    { "downloadPath", "/book/" + safeId + "/download" }
                };

                File.WriteAllText(Path.Combine(bookDir, "meta.json"), ser.Serialize(meta), utf8NoBom);
                SendJson(stream, 200, ser.Serialize(new Dictionary<string, object>
                {
                    { "ok", true },
                    { "book", meta }
                }));
            }
            catch (Exception ex)
            {
                SendJson(stream, 500, CreateSerializer().Serialize(new Dictionary<string, object> { { "error", ex.Message } }));
            }
            return;
        }

        if (method == "DELETE" && path.StartsWith("/api/books/"))
        {
            string id = SanitizeId(path.Substring("/api/books/".Length).Trim('/'));
            if (string.IsNullOrEmpty(id))
            {
                SendJson(stream, 400, "{\"error\":\"Invalid book id\"}");
                return;
            }
            string bookDir = Path.Combine(_booksDir, id);
            if (Directory.Exists(bookDir))
            {
                Directory.Delete(bookDir, true);
            }
            SendJson(stream, 200, "{\"ok\":true}");
            return;
        }

        // Serve book viewer: /book/<id> or /book/<id>/download
        if (method == "GET" && path.StartsWith("/book/"))
        {
            string sub = path.Substring("/book/".Length).Trim('/');
            string[] parts = sub.Split('/');
            string id = SanitizeId(parts.Length > 0 ? parts[0] : "");
            bool isDownload = parts.Length > 1 && parts[1].Equals("download", StringComparison.OrdinalIgnoreCase);

            if (!string.IsNullOrEmpty(id))
            {
                string bookDir = Path.Combine(_booksDir, id);
                string htmlPath = Path.Combine(bookDir, "index.html");
                if (File.Exists(htmlPath))
                {
                    byte[] data = File.ReadAllBytes(htmlPath);
                    Dictionary<string, string> extra = null;
                    if (isDownload)
                    {
                        string dlName = "flipz-" + id + ".html";
                        try
                        {
                            string metaPath = Path.Combine(bookDir, "meta.json");
                            if (File.Exists(metaPath))
                            {
                                var meta = CreateSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(metaPath, Encoding.UTF8));
                                if (meta != null && meta.ContainsKey("title"))
                                {
                                    string slug = Regex.Replace(Convert.ToString(meta["title"]), @"[^a-zA-Z0-9\-_]+", "-").Trim('-');
                                    if (!string.IsNullOrEmpty(slug)) dlName = slug + "-flipz.html";
                                }
                            }
                        }
                        catch { }
                        extra = new Dictionary<string, string>
                        {
                            { "Content-Disposition", "attachment; filename=\"" + dlName + "\"" }
                        };
                    }
                    SendResponse(stream, 200, "OK", "text/html; charset=utf-8", data, extra);
                    return;
                }
            }
            SendText(stream, 404, "Not Found", "Flipbook not found");
            return;
        }

        // Serve static files from public/
        if (method == "GET" || method == "HEAD")
        {
            string relPath = path.TrimStart('/');
            if (string.IsNullOrEmpty(relPath)) relPath = "index.html";
            string fullPath = Path.GetFullPath(Path.Combine(_publicDir, relPath.Replace('/', Path.DirectorySeparatorChar)));

            if (!fullPath.StartsWith(_publicDir, StringComparison.OrdinalIgnoreCase))
            {
                SendText(stream, 403, "Forbidden", "Access denied");
                return;
            }

            if (Directory.Exists(fullPath))
                fullPath = Path.Combine(fullPath, "index.html");

            if (!File.Exists(fullPath))
            {
                SendText(stream, 404, "Not Found", "File not found");
                return;
            }

            string ext = Path.GetExtension(fullPath);
            string mime = MimeTypes.ContainsKey(ext) ? MimeTypes[ext] : "application/octet-stream";
            byte[] fileBytes = method == "HEAD" ? new byte[0] : File.ReadAllBytes(fullPath);

            var extra = new Dictionary<string, string>();
            if (relPath.Equals("sw.js", StringComparison.OrdinalIgnoreCase))
            {
                extra["Service-Worker-Allowed"] = "/";
                extra["Cache-Control"] = "no-cache";
            }
            else if (relPath.StartsWith("vendor/", StringComparison.OrdinalIgnoreCase))
            {
                extra["Cache-Control"] = "public, max-age=86400";
            }

            SendResponse(stream, 200, "OK", mime, fileBytes, extra);
            return;
        }

        SendText(stream, 405, "Method Not Allowed", "Method not allowed");
    }

    private void HandleOfficeConvert(NetworkStream stream, Dictionary<string, string> headers, byte[] body)
    {
        if (body == null || body.Length == 0)
        {
            SendJson(stream, 400, "{\"error\":\"File rong hoac khong hop le.\"}");
            return;
        }

        string rawName = headers.ContainsKey("X-File-Name") ? Uri.UnescapeDataString(headers["X-File-Name"]) : "document.docx";
        string ext = Path.GetExtension(rawName).ToLowerInvariant();
        string[] allowed = { ".docx", ".doc", ".rtf", ".odt", ".pptx", ".ppt", ".ppsx", ".odp" };
        if (!allowed.Contains(ext))
        {
            SendJson(stream, 400, "{\"error\":\"Dinh dang file khong duoc ho tro. Hay chon PDF, Word (.docx/.doc) hoac PowerPoint (.pptx/.ppt).\"}");
            return;
        }

        if (!File.Exists(_converterScript))
        {
            SendJson(stream, 500, "{\"error\":\"Thieu script convert-office.ps1.\"}");
            return;
        }

        string jobDir = Path.Combine(_tmpDir, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(jobDir);
        string inPath = Path.Combine(jobDir, "input" + ext);
        string outPdf = Path.Combine(jobDir, "output.pdf");
        string bmPath = Path.Combine(jobDir, "bookmarks.json");

        try
        {
            File.WriteAllBytes(inPath, body);

            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = string.Format(
                    "-STA -NoProfile -ExecutionPolicy Bypass -File \"{0}\" -InputPath \"{1}\" -OutputPdfPath \"{2}\" -BookmarksOutPath \"{3}\"",
                    _converterScript, inPath, outPdf, bmPath),
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };

            string stdout = "";
            string stderr = "";
            using (var proc = Process.Start(psi))
            {
                stdout = proc.StandardOutput.ReadToEnd();
                stderr = proc.StandardError.ReadToEnd();
                if (!proc.WaitForExit(120000))
                {
                    try { proc.Kill(); } catch { }
                    SendJson(stream, 504, "{\"error\":\"Qua thoi gian chuyen doi file (120s). Hay kiem tra file co bi khoa mat khau khong.\"}");
                    return;
                }
                if (proc.ExitCode != 0 || !File.Exists(outPdf))
                {
                    string errMsg = string.IsNullOrWhiteSpace(stderr) ? "Khong the chuyen doi file sang PDF." : stderr.Trim();
                    SendJson(stream, 500, CreateSerializer().Serialize(new Dictionary<string, object> { { "error", errMsg } }));
                    return;
                }
            }

            byte[] pdfBytes = File.ReadAllBytes(outPdf);
            var extra = new Dictionary<string, string>
            {
                { "X-FlipZ-Engine", (stdout ?? "").Trim() },
                { "Access-Control-Expose-Headers", "X-FlipZ-Bookmarks, X-FlipZ-Engine" }
            };

            if (File.Exists(bmPath))
            {
                byte[] bmBytes = File.ReadAllBytes(bmPath);
                if (bmBytes.Length > 0 && bmBytes.Length < 65536)
                {
                    extra["X-FlipZ-Bookmarks"] = Convert.ToBase64String(bmBytes);
                }
            }

            SendResponse(stream, 200, "OK", "application/pdf", pdfBytes, extra);
        }
        catch (Exception ex)
        {
            SendJson(stream, 500, CreateSerializer().Serialize(new Dictionary<string, object> { { "error", ex.Message } }));
        }
        finally
        {
            try { if (Directory.Exists(jobDir)) Directory.Delete(jobDir, true); } catch { }
        }
    }

    private static string SanitizeId(string input)
    {
        if (string.IsNullOrEmpty(input)) return "";
        string cleaned = Regex.Replace(input, @"[^a-zA-Z0-9\-_]", "");
        if (cleaned.Length > 48) cleaned = cleaned.Substring(0, 48);
        return cleaned;
    }

    private void SendJson(NetworkStream stream, int code, string json)
    {
        byte[] data = Encoding.UTF8.GetBytes(json);
        SendResponse(stream, code, StatusReason(code), "application/json; charset=utf-8", data, null);
    }

    private void SendText(NetworkStream stream, int code, string reason, string text)
    {
        byte[] data = Encoding.UTF8.GetBytes(text);
        SendResponse(stream, code, reason, "text/plain; charset=utf-8", data, null);
    }

    private void SendResponse(NetworkStream stream, int code, string reason, string contentType, byte[] body, Dictionary<string, string> extraHeaders)
    {
        var sb = new StringBuilder();
        sb.AppendFormat("HTTP/1.1 {0} {1}\r\n", code, reason);
        sb.AppendFormat("Content-Type: {0}\r\n", contentType);
        sb.AppendFormat("Content-Length: {0}\r\n", body.Length);
        sb.Append("Access-Control-Allow-Origin: *\r\n");
        sb.Append("Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n");
        sb.Append("Access-Control-Allow-Headers: Content-Type, X-File-Name\r\n");
        sb.Append("Connection: close\r\n");
        if (extraHeaders != null)
        {
            foreach (var kv in extraHeaders)
            {
                sb.AppendFormat("{0}: {1}\r\n", kv.Key, kv.Value);
            }
        }
        sb.Append("\r\n");

        byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
        stream.Write(headerBytes, 0, headerBytes.Length);
        if (body.Length > 0)
            stream.Write(body, 0, body.Length);
        stream.Flush();
    }

    private static string StatusReason(int code)
    {
        switch (code)
        {
            case 200: return "OK";
            case 204: return "No Content";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 413: return "Payload Too Large";
            default: return "Internal Server Error";
        }
    }
}
"@

Add-Type -TypeDefinition $ServerSource -ReferencedAssemblies "System.Web.Extensions"

$ips = [FlipZServer]::GetLanIPv4Addresses()
$primaryIp = if ($ips.Count -gt 0) { $ips[0] } else { "127.0.0.1" }

Write-Host ""
Write-Host "  ================================================" -ForegroundColor Magenta
Write-Host "   FlipZ - PDF Flipbook + QR + Offline HTML App   " -ForegroundColor Green
Write-Host "  ================================================" -ForegroundColor Magenta
Write-Host "   May tinh : http://localhost:$Port" -ForegroundColor Cyan
Write-Host "   Wi-Fi/LAN: http://${primaryIp}:$Port" -ForegroundColor Yellow
Write-Host "   Nhan Ctrl+C de tat server." -ForegroundColor DarkGray
Write-Host ""

if (-not $NoBrowser) {
    Start-Process "http://localhost:$Port"
}

$server = New-Object FlipZServer($PublicDir, $BooksDir, $Port)
try {
    $server.Start()
}
finally {
    $server.Stop()
}
