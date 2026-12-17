/*
 * POKETATO · Servidor
 * --------------------------------------------------------------------------
 * Servidor de un solo archivo, sin dependencias. Requiere Java 17 o superior.
 *
 *   java server/PoketatoServer.java                  (localhost:8080)
 *   java server/PoketatoServer.java --port 9000
 *   java server/PoketatoServer.java --host 0.0.0.0   (aceptar conexiones de la red)
 *   java server/PoketatoServer.java --reset-admin    (nuevo código para el admin)
 *
 * Otras opciones: --root <carpeta del juego>, --data <carpeta de datos>,
 *                 --trust-proxy (detrás de nginx/Caddy), --secure-cookie (HTTPS).
 *
 * Sirve el juego (index.html, js/, styles.css) y una API JSON en /api/*.
 * Guarda todo en la carpeta data/:
 *   data/users.json     cuentas (contraseñas con PBKDF2-SHA256)
 *   data/sessions.json  sesiones activas (solo el hash del token)
 *   data/saves/*.json   progreso de cada entrenador
 */

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public class PoketatoServer {
    static final String VERSION = "1.0";
    static final String ADMIN_KEY = "its_angel_king";
    static final String ADMIN_NAME = "Its_Angel_King";
    static final Pattern NAME = Pattern.compile("^[a-zA-Z0-9_]{3,20}$");
    static final int ITERATIONS = 150_000;
    static final long SESSION_TTL_MS = 30L * 24 * 3600 * 1000;
    static final int MAX_BODY = 1_000_000;
    static final String COOKIE = "poketato_session";
    static final int MAX_FAILS = 10;
    static final long FAIL_WINDOW_MS = 15 * 60 * 1000;
    static final Set<String> HIDDEN_DIRS = Set.of("data", "server", "tools", "_respaldo_v1");

    static final SecureRandom RNG = new SecureRandom();
    static final Object LOCK = new Object();
    static final Map<String, long[]> FAILS = new ConcurrentHashMap<>();

    static Path root, dataDir, savesDir, usersFile, sessionsFile;
    static Map<String, Object> users;
    static Map<String, Object> sessions;
    static boolean trustProxy = false, secureCookie = false;

    /* ======================================================================
       Arranque
       ====================================================================== */
    public static void main(String[] args) throws Exception {
        int port = intEnv("PORT", 8080);
        String host = System.getenv().getOrDefault("HOST", "127.0.0.1");
        String rootArg = null, dataArg = null;
        boolean resetAdmin = false;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--port" -> port = Integer.parseInt(args[++i]);
                case "--host" -> host = args[++i];
                case "--root" -> rootArg = args[++i];
                case "--data" -> dataArg = args[++i];
                case "--trust-proxy" -> trustProxy = true;
                case "--secure-cookie" -> secureCookie = true;
                case "--reset-admin" -> resetAdmin = true;
                default -> { System.err.println("Opción desconocida: " + args[i]); System.exit(1); }
            }
        }
        root = (rootArg != null ? Paths.get(rootArg) : detectRoot()).toAbsolutePath().normalize();
        dataDir = (dataArg != null ? Paths.get(dataArg) : root.resolve("data")).toAbsolutePath().normalize();
        savesDir = dataDir.resolve("saves");
        Files.createDirectories(savesDir);
        usersFile = dataDir.resolve("users.json");
        sessionsFile = dataDir.resolve("sessions.json");
        users = readMap(usersFile);
        sessions = readMap(sessionsFile);
        purgeSessions();
        ensureAdmin(resetAdmin);

        HttpServer server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.createContext("/", PoketatoServer::handle);
        server.setExecutor(Executors.newFixedThreadPool(16));
        server.start();

        String shownHost = host.equals("0.0.0.0") ? "localhost" : host;
        System.out.println();
        System.out.println("  POKETATO · servidor " + VERSION);
        System.out.println("  ------------------------------------------------");
        System.out.println("  Juego:  http://" + shownHost + ":" + port + "/");
        System.out.println("  Datos:  " + dataDir);
        System.out.println("  Cuentas registradas: " + users.size());
        Map<String, Object> admin = user(ADMIN_KEY);
        if (admin != null && bool(admin, "needsPasswordSetup")) {
            System.out.println();
            System.out.println("  >> El administrador " + ADMIN_NAME + " aún no tiene contraseña.");
            System.out.println("  >> Entra con ese nombre y usa este código: " + admin.get("setupCode"));
        }
        System.out.println();
        System.out.println("  Pulsa Ctrl+C para detener el servidor.");
        System.out.println();
    }

    static Path detectRoot() {
        Path cwd = Paths.get("").toAbsolutePath();
        if (Files.exists(cwd.resolve("index.html"))) return cwd;
        if (cwd.getParent() != null && Files.exists(cwd.getParent().resolve("index.html"))) return cwd.getParent();
        return cwd;
    }

    static int intEnv(String name, int fallback) {
        try { return Integer.parseInt(System.getenv(name)); } catch (Exception e) { return fallback; }
    }

    static void ensureAdmin(boolean reset) throws IOException {
        synchronized (LOCK) {
            Map<String, Object> admin = user(ADMIN_KEY);
            if (admin == null) {
                admin = new LinkedHashMap<>();
                admin.put("username", ADMIN_NAME);
                admin.put("role", "admin");
                admin.put("createdAt", now());
                users.put(ADMIN_KEY, admin);
                reset = true;
            }
            admin.put("role", "admin");
            if (reset) {
                admin.put("needsPasswordSetup", true);
                admin.remove("salt");
                admin.remove("passwordHash");
                removeSessionsOf(ADMIN_KEY, null);
            }
            if (bool(admin, "needsPasswordSetup") && admin.get("setupCode") == null) admin.put("setupCode", newCode());
            writeUsers();
            writeSessions();
        }
    }

    /* ======================================================================
       Enrutado
       ====================================================================== */
    static void handle(HttpExchange ex) {
        try {
            ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
            ex.getResponseHeaders().set("Referrer-Policy", "same-origin");
            String path = ex.getRequestURI().getPath();
            if (path.startsWith("/api/")) api(ex, path.substring(4));
            else serveStatic(ex, path);
        } catch (ApiError e) {
            safeJson(ex, e.status, Map.of("error", e.getMessage()));
        } catch (Exception e) {
            e.printStackTrace();
            safeJson(ex, 500, Map.of("error", "Error interno del servidor."));
        } finally {
            ex.close();
        }
    }

    static void api(HttpExchange ex, String route) throws Exception {
        String method = ex.getRequestMethod();
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        if (!method.equals("GET") && !"poketato".equals(ex.getRequestHeaders().getFirst("X-Requested-With"))) {
            throw new ApiError(403, "Petición rechazada.");
        }
        switch (method + " " + route) {
            case "GET /health" -> sendJson(ex, 200, Map.of("ok", true, "version", VERSION));
            case "POST /auth/check" -> check(ex);
            case "POST /auth/register" -> register(ex);
            case "POST /auth/login" -> login(ex);
            case "POST /auth/setup" -> setup(ex);
            case "POST /auth/logout" -> logout(ex);
            case "POST /auth/password" -> changePassword(ex);
            case "GET /me" -> sendJson(ex, 200, Map.of("user", publicUser(requireUser(ex))));
            case "GET /profile" -> getProfile(ex);
            case "PUT /profile" -> putProfile(ex);
            case "GET /admin/users" -> adminUsers(ex);
            default -> {
                if (route.startsWith("/admin/users/")) adminAction(ex, method, route.substring("/admin/users/".length()));
                else throw new ApiError(404, "Ruta no encontrada.");
            }
        }
    }

    /* ======================================================================
       Autenticación
       ====================================================================== */
    static void check(HttpExchange ex) throws IOException {
        String name = str(body(ex), "username").trim();
        if (!NAME.matcher(name).matches()) { sendJson(ex, 200, Map.of("status", "invalid")); return; }
        Map<String, Object> u;
        synchronized (LOCK) { u = user(name.toLowerCase()); }
        if (u == null) sendJson(ex, 200, Map.of("status", "register", "username", name));
        else sendJson(ex, 200, Map.of("status", bool(u, "needsPasswordSetup") ? "setup" : "login", "username", u.get("username")));
    }

    static void register(HttpExchange ex) throws Exception {
        String ip = clientIp(ex);
        checkRate(ip);
        Map<String, Object> b = body(ex);
        String name = str(b, "username").trim();
        String password = str(b, "password");
        if (!NAME.matcher(name).matches()) throw new ApiError(400, "El nombre debe tener 3–20 caracteres: letras, números o guion bajo.");
        validatePassword(password);
        String key = name.toLowerCase();
        synchronized (LOCK) { if (user(key) != null) throw new ApiError(409, "Ese nombre de entrenador ya está ocupado."); }
        String salt = randomB64(16);
        String hash = hash(password, salt);
        synchronized (LOCK) {
            if (user(key) != null) throw new ApiError(409, "Ese nombre de entrenador ya está ocupado.");
            Map<String, Object> u = new LinkedHashMap<>();
            u.put("username", name);
            u.put("role", "user");
            u.put("needsPasswordSetup", false);
            u.put("salt", salt);
            u.put("passwordHash", hash);
            u.put("createdAt", now());
            u.put("lastLogin", now());
            users.put(key, u);
            writeUsers();
            fail(ip);   // cada registro cuenta como intento: limita la creación masiva de cuentas
            log("Nueva cuenta: " + name);
            startSession(ex, key);
            sendJson(ex, 201, Map.of("user", publicUser(key), "isNew", true));
        }
    }

    static void login(HttpExchange ex) throws Exception {
        String ip = clientIp(ex);
        checkRate(ip);
        Map<String, Object> b = body(ex);
        String key = str(b, "username").trim().toLowerCase();
        String password = str(b, "password");
        Map<String, Object> u;
        synchronized (LOCK) { u = user(key); }
        if (u == null) throw new ApiError(404, "No existe ninguna cuenta con ese nombre.");
        if (bool(u, "needsPasswordSetup")) throw new ApiError(409, "Esta cuenta necesita configurar una contraseña nueva.");
        if (!verify(password, (String) u.get("salt"), (String) u.get("passwordHash"))) {
            fail(ip);
            throw new ApiError(401, "Contraseña incorrecta.");
        }
        FAILS.remove(ip);
        synchronized (LOCK) {
            u.put("lastLogin", now());
            writeUsers();
            startSession(ex, key);
        }
        sendJson(ex, 200, Map.of("user", publicUser(key)));
    }

    static void setup(HttpExchange ex) throws Exception {
        String ip = clientIp(ex);
        checkRate(ip);
        Map<String, Object> b = body(ex);
        String key = str(b, "username").trim().toLowerCase();
        String code = str(b, "code").trim();
        String password = str(b, "password");
        Map<String, Object> u;
        synchronized (LOCK) { u = user(key); }
        if (u == null || !bool(u, "needsPasswordSetup")) throw new ApiError(409, "Esta cuenta no necesita configuración.");
        Object expected = u.get("setupCode");
        if (expected == null || !expected.toString().equalsIgnoreCase(code)) {
            fail(ip);
            throw new ApiError(401, "El código de configuración no es correcto.");
        }
        validatePassword(password);
        String salt = randomB64(16);
        String hash = hash(password, salt);
        synchronized (LOCK) {
            u.put("salt", salt);
            u.put("passwordHash", hash);
            u.put("needsPasswordSetup", false);
            u.remove("setupCode");
            u.put("lastLogin", now());
            writeUsers();
            FAILS.remove(ip);
            log("Contraseña configurada: " + u.get("username"));
            startSession(ex, key);
        }
        sendJson(ex, 200, Map.of("user", publicUser(key)));
    }

    static void logout(HttpExchange ex) throws IOException {
        String token = cookieToken(ex);
        if (token != null) synchronized (LOCK) { if (sessions.remove(sha256(token)) != null) writeSessions(); }
        ex.getResponseHeaders().add("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0" + (secureCookie ? "; Secure" : ""));
        sendJson(ex, 200, Map.of("ok", true));
    }

    static void changePassword(HttpExchange ex) throws Exception {
        String key = requireUser(ex);
        String ip = clientIp(ex);
        checkRate(ip);
        Map<String, Object> b = body(ex);
        String oldPassword = str(b, "oldPassword");
        String newPassword = str(b, "newPassword");
        Map<String, Object> u;
        synchronized (LOCK) { u = user(key); }
        if (u == null) throw new ApiError(401, "La cuenta ya no existe.");
        if (!verify(oldPassword, (String) u.get("salt"), (String) u.get("passwordHash"))) {
            fail(ip);
            throw new ApiError(401, "La contraseña actual no es correcta.");
        }
        validatePassword(newPassword);
        String salt = randomB64(16);
        String hash = hash(newPassword, salt);
        synchronized (LOCK) {
            if (user(key) == null) throw new ApiError(401, "La cuenta ya no existe.");
            u.put("salt", salt);
            u.put("passwordHash", hash);
            writeUsers();
            removeSessionsOf(key, sha256(cookieToken(ex)));
            writeSessions();
        }
        sendJson(ex, 200, Map.of("ok", true));
    }

    static void validatePassword(String password) {
        if (password.length() < 8) throw new ApiError(400, "La contraseña debe tener al menos 8 caracteres.");
        if (password.length() > 200) throw new ApiError(400, "La contraseña es demasiado larga.");
    }

    /* ======================================================================
       Progreso
       ====================================================================== */
    static void getProfile(HttpExchange ex) throws IOException {
        String key = requireUser(ex);
        Path file = saveFile(key);
        String raw;
        synchronized (LOCK) { raw = Files.exists(file) ? Files.readString(file) : null; }
        byte[] out = ("{\"profile\":" + (raw == null ? "null" : raw) + "}").getBytes(StandardCharsets.UTF_8);
        send(ex, 200, "application/json; charset=utf-8", out);
    }

    static void putProfile(HttpExchange ex) throws IOException {
        String key = requireUser(ex);
        Object profile = body(ex).get("profile");
        if (!(profile instanceof Map)) throw new ApiError(400, "Falta el progreso que guardar.");
        String json = Json.write(profile);
        synchronized (LOCK) {
            if (user(key) == null) throw new ApiError(401, "La cuenta ya no existe.");
            writeAtomic(saveFile(key), json);
        }
        sendJson(ex, 200, Map.of("ok", true, "savedAt", now()));
    }

    static Path saveFile(String key) { return savesDir.resolve(key + ".json"); }

    /* ======================================================================
       Administración
       ====================================================================== */
    static String requireAdmin(HttpExchange ex) {
        String key = requireUser(ex);
        synchronized (LOCK) {
            if (!"admin".equals(user(key).get("role"))) throw new ApiError(403, "Solo los administradores pueden hacer esto.");
        }
        return key;
    }

    static void adminUsers(HttpExchange ex) throws IOException {
        String self = requireAdmin(ex);
        List<Map<String, Object>> list = new ArrayList<>();
        synchronized (LOCK) {
            for (Map.Entry<String, Object> entry : users.entrySet()) {
                @SuppressWarnings("unchecked") Map<String, Object> u = (Map<String, Object>) entry.getValue();
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("key", entry.getKey());
                row.put("username", u.get("username"));
                row.put("role", u.get("role"));
                row.put("needsPasswordSetup", bool(u, "needsPasswordSetup"));
                if (bool(u, "needsPasswordSetup")) row.put("setupCode", u.get("setupCode"));
                row.put("createdAt", u.get("createdAt"));
                row.put("lastLogin", u.get("lastLogin"));
                row.put("isSelf", entry.getKey().equals(self));
                row.put("isMain", entry.getKey().equals(ADMIN_KEY));
                try {
                    Path file = saveFile(entry.getKey());
                    if (Files.exists(file) && Json.parse(Files.readString(file)) instanceof Map<?, ?> save) {
                        row.put("bestWave", save.get("bestWave"));
                        row.put("coins", save.get("coins"));
                        row.put("collection", save.get("collection") instanceof Collection<?> c ? c.size() : 0);
                    }
                } catch (Exception ignored) { /* partida ilegible: se muestra sin progreso */ }
                list.add(row);
            }
        }
        sendJson(ex, 200, Map.of("users", list));
    }

    static void adminAction(HttpExchange ex, String method, String rest) throws IOException {
        String self = requireAdmin(ex);
        String[] parts = rest.split("/");
        String target = parts[0].toLowerCase();
        String action = parts.length > 1 ? parts[1] : "";
        synchronized (LOCK) {
            Map<String, Object> u = user(target);
            if (u == null) throw new ApiError(404, "Esa cuenta no existe.");
            if (target.equals(self)) throw new ApiError(400, "No puedes modificar tu propia cuenta desde aquí.");
            if (target.equals(ADMIN_KEY)) throw new ApiError(400, "El administrador principal está protegido.");
            switch (method + " " + action) {
                case "POST role" -> {
                    String role = str(body(ex), "role");
                    if (!role.equals("admin") && !role.equals("user")) throw new ApiError(400, "Rol no válido.");
                    u.put("role", role);
                    writeUsers();
                    log("Rol de " + u.get("username") + " -> " + role);
                    sendJson(ex, 200, Map.of("ok", true));
                }
                case "POST reset" -> {
                    String code = newCode();
                    u.put("needsPasswordSetup", true);
                    u.put("setupCode", code);
                    u.remove("salt");
                    u.remove("passwordHash");
                    writeUsers();
                    removeSessionsOf(target, null);
                    writeSessions();
                    log("Contraseña restablecida: " + u.get("username"));
                    sendJson(ex, 200, Map.of("ok", true, "code", code));
                }
                case "DELETE " -> {
                    users.remove(target);
                    writeUsers();
                    removeSessionsOf(target, null);
                    writeSessions();
                    Files.deleteIfExists(saveFile(target));
                    log("Cuenta eliminada: " + u.get("username"));
                    sendJson(ex, 200, Map.of("ok", true));
                }
                default -> throw new ApiError(404, "Acción no encontrada.");
            }
        }
    }

    /* ======================================================================
       Sesiones (cookie HttpOnly; en disco solo se guarda el hash del token)
       ====================================================================== */
    static void startSession(HttpExchange ex, String key) throws IOException {
        String token = randomB64(32);
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("user", key);
        s.put("expires", System.currentTimeMillis() + SESSION_TTL_MS);
        sessions.put(sha256(token), s);
        purgeSessions();
        writeSessions();
        ex.getResponseHeaders().add("Set-Cookie", COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + (SESSION_TTL_MS / 1000) + (secureCookie ? "; Secure" : ""));
    }

    static String requireUser(HttpExchange ex) {
        String token = cookieToken(ex);
        if (token == null) throw new ApiError(401, "Tu sesión ha caducado. Vuelve a entrar.");
        synchronized (LOCK) {
            Object entry = sessions.get(sha256(token));
            if (!(entry instanceof Map<?, ?> s)) throw new ApiError(401, "Tu sesión ha caducado. Vuelve a entrar.");
            long expires = ((Number) s.get("expires")).longValue();
            String key = (String) s.get("user");
            if (expires < System.currentTimeMillis() || user(key) == null) throw new ApiError(401, "Tu sesión ha caducado. Vuelve a entrar.");
            return key;
        }
    }

    static String cookieToken(HttpExchange ex) {
        List<String> headers = ex.getRequestHeaders().get("Cookie");
        if (headers == null) return null;
        for (String header : headers) {
            for (String part : header.split(";")) {
                String p = part.trim();
                if (p.startsWith(COOKIE + "=")) return p.substring(COOKIE.length() + 1);
            }
        }
        return null;
    }

    static void removeSessionsOf(String key, String keepHash) {
        sessions.entrySet().removeIf(e -> e.getValue() instanceof Map<?, ?> s && key.equals(s.get("user")) && !e.getKey().equals(keepHash));
    }

    static void purgeSessions() {
        long now = System.currentTimeMillis();
        sessions.entrySet().removeIf(e -> !(e.getValue() instanceof Map<?, ?> s) || !(s.get("expires") instanceof Number n) || n.longValue() < now);
    }

    /* ======================================================================
       Límite de intentos fallidos
       ====================================================================== */
    static void checkRate(String ip) {
        long[] f = FAILS.get(ip);
        if (f != null && System.currentTimeMillis() - f[1] < FAIL_WINDOW_MS && f[0] >= MAX_FAILS) {
            throw new ApiError(429, "Demasiados intentos fallidos. Espera unos minutos y vuelve a probar.");
        }
    }

    static void fail(String ip) {
        FAILS.compute(ip, (k, f) -> {
            long now = System.currentTimeMillis();
            if (f == null || now - f[1] > FAIL_WINDOW_MS) return new long[]{1, now};
            f[0]++;
            return f;
        });
    }

    static String clientIp(HttpExchange ex) {
        if (trustProxy) {
            String forwarded = ex.getRequestHeaders().getFirst("X-Forwarded-For");
            if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        }
        return ex.getRemoteAddress().getAddress().getHostAddress();
    }

    /* ======================================================================
       Contraseñas
       ====================================================================== */
    static String hash(String password, String saltB64) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), Base64.getDecoder().decode(saltB64), ITERATIONS, 256);
        byte[] out = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        spec.clearPassword();
        return Base64.getEncoder().encodeToString(out);
    }

    static boolean verify(String password, String salt, String expected) throws Exception {
        if (salt == null || expected == null) return false;
        return MessageDigest.isEqual(hash(password, salt).getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
    }

    static String randomB64(int bytes) {
        byte[] b = new byte[bytes];
        RNG.nextBytes(b);
        return bytes == 16 ? Base64.getEncoder().encodeToString(b) : Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    static String newCode() {
        String alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 6; i++) sb.append(alphabet.charAt(RNG.nextInt(alphabet.length())));
        return sb.toString();
    }

    static String sha256(String text) {
        if (text == null) return "";
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(d);
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    /* ======================================================================
       Archivos estáticos (el juego)
       ====================================================================== */
    static void serveStatic(HttpExchange ex, String path) throws IOException {
        String method = ex.getRequestMethod();
        if (!method.equals("GET") && !method.equals("HEAD")) throw new ApiError(405, "Método no permitido.");
        if (path.equals("/") || path.isEmpty()) path = "/index.html";
        Path file = root.resolve(path.substring(1)).normalize();
        if (!file.startsWith(root) || !Files.isRegularFile(file)) { notFound(ex); return; }
        Path rel = root.relativize(file);
        for (Path part : rel) {
            if (part.toString().startsWith(".")) { notFound(ex); return; }
        }
        if (rel.getNameCount() > 0 && HIDDEN_DIRS.contains(rel.getName(0).toString())) { notFound(ex); return; }
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        /* Revalidación: si el navegador ya tiene esta versión, responde 304 sin reenviar el archivo. */
        long modified = Files.getLastModifiedTime(file).toMillis() / 1000 * 1000;
        String lastModified = java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME
                .format(java.time.Instant.ofEpochMilli(modified).atZone(java.time.ZoneOffset.UTC));
        ex.getResponseHeaders().set("Last-Modified", lastModified);
        String since = ex.getRequestHeaders().getFirst("If-Modified-Since");
        if (since != null) {
            try {
                long sinceMs = java.time.ZonedDateTime.parse(since, java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli();
                if (modified <= sinceMs) { ex.sendResponseHeaders(304, -1); return; }
            } catch (Exception ignored) { /* cabecera mal formada: se envía el archivo */ }
        }
        if (method.equals("HEAD")) {
            ex.getResponseHeaders().set("Content-Type", contentType(file));
            ex.sendResponseHeaders(200, -1);
            return;
        }
        send(ex, 200, contentType(file), Files.readAllBytes(file));
    }

    static void notFound(HttpExchange ex) throws IOException {
        send(ex, 404, "text/plain; charset=utf-8", "No encontrado".getBytes(StandardCharsets.UTF_8));
    }

    static String contentType(Path file) {
        String n = file.getFileName().toString().toLowerCase();
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".ogg")) return "audio/ogg";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    /* ======================================================================
       Utilidades HTTP y de datos
       ====================================================================== */
    static Map<String, Object> body(HttpExchange ex) throws IOException {
        try (InputStream in = ex.getRequestBody()) {
            byte[] data = in.readNBytes(MAX_BODY + 1);
            if (data.length > MAX_BODY) throw new ApiError(413, "Los datos enviados son demasiado grandes.");
            if (data.length == 0) return new LinkedHashMap<>();
            Object parsed = Json.parse(new String(data, StandardCharsets.UTF_8));
            if (!(parsed instanceof Map)) throw new ApiError(400, "Se esperaba un objeto JSON.");
            @SuppressWarnings("unchecked") Map<String, Object> map = (Map<String, Object>) parsed;
            return map;
        }
    }

    static String str(Map<String, Object> map, String key) {
        Object v = map.get(key);
        return v instanceof String s ? s : "";
    }

    static boolean bool(Map<String, Object> map, String key) {
        return Boolean.TRUE.equals(map.get(key));
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> user(String key) {
        Object u = users.get(key);
        return u instanceof Map ? (Map<String, Object>) u : null;
    }

    static Map<String, Object> publicUser(String key) {
        Map<String, Object> u = user(key);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("key", key);
        out.put("username", u.get("username"));
        out.put("role", u.get("role"));
        return out;
    }

    static void sendJson(HttpExchange ex, int status, Object payload) throws IOException {
        send(ex, status, "application/json; charset=utf-8", Json.write(payload).getBytes(StandardCharsets.UTF_8));
    }

    static void safeJson(HttpExchange ex, int status, Object payload) {
        try { sendJson(ex, status, payload); } catch (Exception ignored) { /* la respuesta ya había empezado */ }
    }

    static void send(HttpExchange ex, int status, String type, byte[] bytes) throws IOException {
        ex.getResponseHeaders().set("Content-Type", type);
        ex.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) try (OutputStream out = ex.getResponseBody()) { out.write(bytes); }
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> readMap(Path file) {
        try {
            if (Files.exists(file) && Json.parse(Files.readString(file)) instanceof Map<?, ?> m) return (Map<String, Object>) m;
        } catch (Exception e) {
            System.err.println("No se pudo leer " + file + ": " + e.getMessage());
            try { Files.copy(file, file.resolveSibling(file.getFileName() + ".corrupto"), StandardCopyOption.REPLACE_EXISTING); } catch (IOException ignored) { }
        }
        return new LinkedHashMap<>();
    }

    static void writeUsers() throws IOException { writeAtomic(usersFile, Json.write(users)); }
    static void writeSessions() throws IOException { writeAtomic(sessionsFile, Json.write(sessions)); }

    static void writeAtomic(Path target, String content) throws IOException {
        Path tmp = target.resolveSibling(target.getFileName() + ".tmp");
        Files.writeString(tmp, content, StandardCharsets.UTF_8);
        try {
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    static String now() { return Instant.now().toString(); }
    static void log(String message) { System.out.println("  [" + Instant.now().toString().substring(0, 19).replace('T', ' ') + "] " + message); }

    static final class ApiError extends RuntimeException {
        final int status;
        ApiError(int status, String message) { super(message); this.status = status; }
    }

    /* ======================================================================
       JSON mínimo (lectura y escritura)
       ====================================================================== */
    static final class Json {
        private final String s;
        private int i = 0, depth = 0;

        private Json(String s) { this.s = s; }

        static Object parse(String text) {
            try {
                Json j = new Json(text);
                j.ws();
                Object v = j.value();
                j.ws();
                if (j.i != text.length()) throw bad();
                return v;
            } catch (ApiError e) {
                throw e;
            } catch (RuntimeException e) {
                throw bad();
            }
        }

        static ApiError bad() { return new ApiError(400, "JSON no válido."); }

        private void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }

        private Object value() {
            if (i >= s.length()) throw bad();
            char c = s.charAt(i);
            switch (c) {
                case '{': return object();
                case '[': return array();
                case '"': return string();
                case 't': literal("true"); return Boolean.TRUE;
                case 'f': literal("false"); return Boolean.FALSE;
                case 'n': literal("null"); return null;
                default: return number();
            }
        }

        private void literal(String word) {
            if (!s.startsWith(word, i)) throw bad();
            i += word.length();
        }

        private Map<String, Object> object() {
            if (++depth > 64) throw bad();
            i++;
            Map<String, Object> map = new LinkedHashMap<>();
            ws();
            if (s.charAt(i) == '}') { i++; depth--; return map; }
            while (true) {
                ws();
                if (s.charAt(i) != '"') throw bad();
                String key = string();
                ws();
                if (s.charAt(i++) != ':') throw bad();
                ws();
                map.put(key, value());
                ws();
                char c = s.charAt(i++);
                if (c == ',') continue;
                if (c == '}') { depth--; return map; }
                throw bad();
            }
        }

        private List<Object> array() {
            if (++depth > 64) throw bad();
            i++;
            List<Object> list = new ArrayList<>();
            ws();
            if (s.charAt(i) == ']') { i++; depth--; return list; }
            while (true) {
                ws();
                list.add(value());
                ws();
                char c = s.charAt(i++);
                if (c == ',') continue;
                if (c == ']') { depth--; return list; }
                throw bad();
            }
        }

        private String string() {
            i++;
            StringBuilder sb = new StringBuilder();
            while (true) {
                char c = s.charAt(i++);
                if (c == '"') return sb.toString();
                if (c != '\\') { sb.append(c); continue; }
                char e = s.charAt(i++);
                switch (e) {
                    case '"', '\\', '/' -> sb.append(e);
                    case 'b' -> sb.append('\b');
                    case 'f' -> sb.append('\f');
                    case 'n' -> sb.append('\n');
                    case 'r' -> sb.append('\r');
                    case 't' -> sb.append('\t');
                    case 'u' -> { sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; }
                    default -> throw bad();
                }
            }
        }

        private Object number() {
            int start = i;
            while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            String n = s.substring(start, i);
            if (n.isEmpty()) throw bad();
            if (n.contains(".") || n.contains("e") || n.contains("E")) return Double.parseDouble(n);
            try { return Long.parseLong(n); } catch (NumberFormatException e) { return Double.parseDouble(n); }
        }

        static String write(Object value) {
            StringBuilder sb = new StringBuilder();
            write(value, sb);
            return sb.toString();
        }

        private static void write(Object v, StringBuilder sb) {
            if (v == null) sb.append("null");
            else if (v instanceof String str) quote(str, sb);
            else if (v instanceof Boolean) sb.append(v);
            else if (v instanceof Double d) {
                if (d.isNaN() || d.isInfinite()) sb.append("null");
                else if (d == Math.rint(d) && Math.abs(d) < 1e15) sb.append(d.longValue());
                else sb.append(d);
            } else if (v instanceof Number) sb.append(v);
            else if (v instanceof Map<?, ?> map) {
                sb.append('{');
                Iterator<? extends Map.Entry<?, ?>> it = map.entrySet().iterator();
                while (it.hasNext()) {
                    Map.Entry<?, ?> e = it.next();
                    quote(String.valueOf(e.getKey()), sb);
                    sb.append(':');
                    write(e.getValue(), sb);
                    if (it.hasNext()) sb.append(',');
                }
                sb.append('}');
            } else if (v instanceof Collection<?> list) {
                sb.append('[');
                Iterator<?> it = list.iterator();
                while (it.hasNext()) { write(it.next(), sb); if (it.hasNext()) sb.append(','); }
                sb.append(']');
            } else quote(v.toString(), sb);
        }

        private static void quote(String str, StringBuilder sb) {
            sb.append('"');
            for (int k = 0; k < str.length(); k++) {
                char c = str.charAt(k);
                switch (c) {
                    case '"' -> sb.append("\\\"");
                    case '\\' -> sb.append("\\\\");
                    case '\n' -> sb.append("\\n");
                    case '\r' -> sb.append("\\r");
                    case '\t' -> sb.append("\\t");
                    default -> {
                        if (c < 0x20 || c == 0x2028 || c == 0x2029) sb.append(String.format("\\u%04x", (int) c));
                        else sb.append(c);
                    }
                }
            }
            sb.append('"');
        }
    }
}
