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
 * Sirve el juego (index.html, js/, css/) y una API JSON en /api/*.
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
    static final Set<String> HIDDEN_DIRS = Set.of("data", "server", "tools", "_respaldo_v1", "jdk");

    static final SecureRandom RNG = new SecureRandom();
    static final Object LOCK = new Object();
    static final Map<String, long[]> FAILS = new ConcurrentHashMap<>();

    static Path root, dataDir, savesDir, usersFile, sessionsFile;
    static Map<String, Object> users;
    static Map<String, Object> sessions;
    static boolean trustProxy = false, secureCookie = false;
    static Path runsFile, backupsDir, boardsFile;
    /* Hora de Madrid para la recompensa diaria y las copias, esté donde esté el servidor */
    static final java.time.ZoneId ZONE = java.time.ZoneId.of("Europe/Madrid");
    static final int BACKUPS_KEPT = 14;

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
        Game.loadDex(root);
        usersFile = dataDir.resolve("users.json");
        sessionsFile = dataDir.resolve("sessions.json");
        runsFile = dataDir.resolve("partidas.json");
        boardsFile = dataDir.resolve("clasificacion.json");
        backupsDir = dataDir.resolve("copias");
        users = readMap(usersFile);
        sessions = readMap(sessionsFile);
        Game.loadRuns(readMap(runsFile));
        Game.BOARDS.putAll(readMap(boardsFile));
        purgeSessions();
        ensureAdmin(resetAdmin);

        HttpServer server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.createContext("/", PoketatoServer::handle);
        server.setExecutor(Executors.newFixedThreadPool(16));
        server.start();
        /* Copia de seguridad al arrancar y luego cada 24 horas */
        java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "copias"); t.setDaemon(true); return t; })
            .scheduleAtFixedRate(PoketatoServer::backupQuietly, 0, 24, java.util.concurrent.TimeUnit.HOURS);
        Thread consoleThread = new Thread(PoketatoServer::console, "consola");
        consoleThread.setDaemon(true);
        consoleThread.start();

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
        boolean local = host.equals("127.0.0.1") || host.equals("localhost") || host.equals("::1");
        if (!local && !secureCookie) {
            System.out.println();
            System.out.println("  !! AVISO: el servidor está abierto a otros equipos sin HTTPS.");
            System.out.println("  !! En tu red de casa vale, pero en internet las contraseñas viajarían sin cifrar.");
            System.out.println("  !! Para internet: pon delante un proxy con HTTPS y arranca con --trust-proxy --secure-cookie (ver README).");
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
            case "GET /ranking" -> ranking(ex);
            case "PUT /profile" -> throw new ApiError(410, "El progreso ya no se envía desde el navegador: actualiza la página.");
            case "GET /admin/users" -> adminUsers(ex);
            default -> {
                if (method.equals("POST") && route.startsWith("/game/")) gameAction(ex, route.substring("/game/".length()));
                else if (route.startsWith("/admin/users/")) adminAction(ex, method, route.substring("/admin/users/".length()));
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
        checkBan(u);   // después de la contraseña: el motivo solo lo ve el dueño de la cuenta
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
        Map<String, Object> p;
        synchronized (LOCK) {
            p = loadProfile(key);
            writeAtomic(saveFile(key), Json.write(p));   // aplica una sola vez las migraciones de formatos antiguos
        }
        sendJson(ex, 200, Map.of("profile", p));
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
                row.put("banned", u.get("banned"));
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
                case "POST ban" -> {
                    String reason = str(body(ex), "reason").trim();
                    if (reason.length() > 120) reason = reason.substring(0, 120);
                    u.put("banned", reason);
                    writeUsers();
                    removeSessionsOf(target, null);
                    writeSessions();
                    Game.RUNS.remove(target);
                    writeRuns();
                    log("Baneado desde la web: " + u.get("username"));
                    sendJson(ex, 200, Map.of("ok", true));
                }
                case "POST unban" -> {
                    u.remove("banned");
                    writeUsers();
                    log("Desbaneado desde la web: " + u.get("username"));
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
                    Game.RUNS.remove(target);
                    writeRuns();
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
            checkBan(user(key));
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
        long now = System.currentTimeMillis();
        if (FAILS.size() > 1000) FAILS.values().removeIf(v -> now - v[1] > FAIL_WINDOW_MS);   // no crece sin límite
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
        /* La ruta real del disco (toRealPath) da el nombre con sus mayúsculas de verdad: en Windows,
           /DATA/users.json abre data/users.json y sin esto se saltaría la lista de carpetas ocultas.
           También descarta enlaces que apunten fuera del juego. */
        Path file;
        try {
            Path asked = root.resolve(path.substring(1)).normalize();
            if (!asked.startsWith(root) || !Files.isRegularFile(asked)) { notFound(ex); return; }
            file = asked.toRealPath();
        } catch (IOException | java.nio.file.InvalidPathException e) { notFound(ex); return; }
        Path realRoot = root.toRealPath();
        if (!file.startsWith(realRoot)) { notFound(ex); return; }
        Path rel = realRoot.relativize(file);
        for (Path part : rel) {
            if (part.toString().startsWith(".")) { notFound(ex); return; }
        }
        if (rel.getNameCount() > 0 && HIDDEN_DIRS.contains(rel.getName(0).toString().toLowerCase())) { notFound(ex); return; }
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

    /* ======================================================================
       Reglas del juego en el servidor (cuentas)
       El navegador ya no puede escribir su progreso: pide acciones (invocar,
       entrenar, reclamar…) y el servidor las valida, las aplica y devuelve el
       perfil. Las partidas se abren y se cierran aquí, y cada oleada superada
       se comprueba (orden, tiempo mínimo y topes de bajas y fichas).
       Los números deben coincidir con js/data.js.
       ====================================================================== */
    static final class Game {
        /* Todos los números salen de js/data.js al arrancar (una sola fuente de verdad) */
        static int[] STARTERS;
        static int TEAM_SIZE, MAX_LEVEL, CHALLENGE_WAVES, GACHA_COST, GACHA_MULTI, GACHA_MULTI_COST, DAILY_REWARD;
        static int END_VICTORY, END_PER_WAVE, START_COINS, LINE_MAX, LINE_BASE, FORTUNE_MAX, EVOLVE_BASE, EVOLVE_MID;
        static final double FORTUNE_STEP = 0.15;
        static final Map<String, Double> REWARD = new LinkedHashMap<>(), RARITY_COST = new LinkedHashMap<>();
        static final Map<String, Integer> WEIGHT = new LinkedHashMap<>(), LEGACY_TRAINER_BASE = new LinkedHashMap<>();
        static final List<String> RARITY_ORDER = List.of("common", "uncommon", "rare", "legendary");
        static final Set<String> BOOL_SETTINGS = Set.of("effects", "sound", "damageNumbers", "showFps", "shake", "haptics");

        /* Pokédex: se lee de js/data.js (una sola fuente de verdad) */
        static int dexSize;
        static String[] stage, rarity, type1;
        static List<List<String>> types = new ArrayList<>();
        static List<List<Integer>> evolvesTo = new ArrayList<>();
        static int[] evolvesFrom;

        static String js;

        /* Lee "const NOMBRE = ..." de data.js; sin él, el servidor no arranca */
        static String jsConst(String name) {
            java.util.regex.Matcher m = Pattern.compile("const " + name + " = ([^;\\n]+);").matcher(js);
            if (!m.find()) throw new IllegalStateException("No se encontró " + name + " en js/data.js");
            return m.group(1).trim();
        }
        static int jsInt(String name) { return Integer.parseInt(jsConst(name)); }
        /* Lee "clave: número" dentro de un trozo de texto */
        static double field(String text, String key) {
            java.util.regex.Matcher m = Pattern.compile("\\b" + key + ":\\s*([0-9.]+)").matcher(text);
            if (!m.find()) throw new IllegalStateException("No se encontró " + key + " en js/data.js");
            return Double.parseDouble(m.group(1));
        }
        static String jsBlock(String start) {
            int a = js.indexOf(start);
            if (a < 0) throw new IllegalStateException("No se encontró " + start + " en js/data.js");
            int depth = 0;
            for (int i = js.indexOf('{', a) >= 0 && js.indexOf('[', a) >= 0 ? Math.min(js.indexOf('{', a), js.indexOf('[', a)) : js.indexOf('{', a); i < js.length(); i++) {
                char c = js.charAt(i);
                if (c == '{' || c == '[') depth++;
                if ((c == '}' || c == ']') && --depth == 0) return js.substring(a, i + 1);
            }
            throw new IllegalStateException("Bloque sin cerrar: " + start);
        }
        static String line(String block, String start) {
            int a = block.indexOf(start);
            if (a < 0) throw new IllegalStateException("No se encontró " + start + " en js/data.js");
            int b = block.indexOf('\n', a);
            return block.substring(a, b < 0 ? block.length() : b);
        }

        /* Fórmulas que el servidor repite: si cambian en el juego, hay que cambiarlas aquí */
        static final Map<String, String> FORMULAS = Map.of(
            "js/data.js", "const WAVE_COINS = wave => Math.min(40, 8 + wave * 1.2);",
            "js/data.js ", "const trainingCost = (base, rank) => Math.round(base * Math.pow(rank + 1, 1.35) / 5) * 5;",
            "js/ui/pokemon.js", "const xpForLevel = level => 10 + level * 6;",
            "js/engine/waves.js", "run.quota = Math.round(8 + run.wave * 3 + Math.max(0, run.wave - 20) * 2);",
            "js/engine/team.js", "const coinMultiplier = run => 1 + (run.upgrades.fortune || 0) * 0.15;");

        static void loadRules(Path root) throws IOException {
            for (Map.Entry<String, String> f : FORMULAS.entrySet())
                if (!Files.readString(root.resolve(f.getKey().trim())).contains(f.getValue()))
                    throw new IllegalStateException("La fórmula ha cambiado en " + f.getKey().trim() + ". Actualiza también la clase Game del servidor:\n    " + f.getValue());
            js = Files.readString(root.resolve("js/data.js"));
            STARTERS = java.util.Arrays.stream(jsConst("STARTERS").replaceAll("[\\[\\] ]", "").split(",")).mapToInt(Integer::parseInt).toArray();
            TEAM_SIZE = jsInt("TEAM_SIZE"); MAX_LEVEL = jsInt("MAX_POKEMON_LEVEL"); CHALLENGE_WAVES = jsInt("CHALLENGE_WAVES");
            GACHA_COST = jsInt("GACHA_COST"); GACHA_MULTI = jsInt("GACHA_MULTI"); GACHA_MULTI_COST = jsInt("GACHA_MULTI_COST");
            DAILY_REWARD = jsInt("DAILY_REWARD"); START_COINS = jsInt("START_COINS");
            String end = jsConst("END_COINS");
            END_VICTORY = (int) field(end, "victory"); END_PER_WAVE = (int) field(end, "perWave");
            String line = jsConst("LINE_TRAINING");
            LINE_MAX = (int) field(line, "max"); LINE_BASE = (int) field(line, "base");
            String evo = jsConst("EVOLVE_LEVEL");
            EVOLVE_BASE = (int) field(evo, "b"); EVOLVE_MID = (int) field(evo, "m");
            FORTUNE_MAX = (int) field(line(jsBlock("const UPGRADES"), "{ id: 'fortune'"), "max");
            String diff = jsBlock("const DIFFICULTIES");
            for (String d : List.of("easy", "normal", "hard")) REWARD.put(d, field(line(diff, "  " + d + ":"), "reward"));
            String rar = jsBlock("const RARITIES");
            for (String r : RARITY_ORDER) { String l = line(rar, "  " + r + ":"); WEIGHT.put(r, (int) field(l, "weight")); RARITY_COST.put(r, field(l, "cost")); }
            String legacy = jsConst("LEGACY_TRAINER_BASE");
            for (String k : List.of("health", "armor", "regen", "move", "range", "crit", "magnet", "dash", "startMp", "fortune")) LEGACY_TRAINER_BASE.put(k, (int) field(legacy, k));
        }

        /* Metajuego (misiones, racha, nivel, retos, colección): el bloque META de data.js, en JSON */
        static Map<String, Object> META;
        @SuppressWarnings("unchecked") static List<Map<String, Object>> metaList(String key) { return (List<Map<String, Object>>) (List<?>) META.get(key); }
        static long metaNum(String key) { return num(META.get(key), 0); }
        static Map<String, Object> metaById(String list, String id) {
            for (Map<String, Object> m : metaList(list)) if (id.equals(m.get("id"))) return m;
            return null;
        }

        static void loadDex(Path root) throws IOException {
            loadRules(root);
            String meta = jsBlock("const META");
            META = map(Json.parse(meta.substring(meta.indexOf('{'))));
            java.util.regex.Matcher m = Pattern.compile("const DEX_RAW = '([^']+)'").matcher(js);
            if (!m.find()) throw new IllegalStateException("No se encontró DEX_RAW en js/data.js");
            String[] entries = m.group(1).split(";");
            dexSize = entries.length;
            stage = new String[dexSize + 1];
            rarity = new String[dexSize + 1];
            type1 = new String[dexSize + 1];
            evolvesFrom = new int[dexSize + 1];
            evolvesTo.add(List.of());
            Map<String, String> stageRarity = Map.of("b", "common", "s", "uncommon", "m", "uncommon", "f", "rare", "l", "legendary");
            for (int id = 1; id <= dexSize; id++) {
                String[] parts = entries[id - 1].split("\\|");
                stage[id] = parts[2];
                rarity[id] = stageRarity.get(parts[2]);
                type1[id] = parts[1].split(",")[0];
                while (types.size() <= id) types.add(List.of());
                types.set(id, List.of(parts[1].split(",")));
                List<Integer> to = id == 133 ? List.of(134, 135, 136) : (parts[2].equals("b") || parts[2].equals("m")) ? List.of(id + 1) : List.of();
                evolvesTo.add(to);
            }
            for (int id = 1; id <= dexSize; id++) for (int t : evolvesTo.get(id)) evolvesFrom[t] = id;
        }

        static boolean validId(int id) { return id >= 1 && id <= dexSize; }
        static int evolveLevel(int id) { return stage[id].equals("b") ? EVOLVE_BASE : stage[id].equals("m") ? EVOLVE_MID : Integer.MAX_VALUE; }
        static int lineRoot(int id) { while (evolvesFrom[id] != 0) id = evolvesFrom[id]; return id; }
        static int lineSize(int root) { int n = 0; List<Integer> q = new ArrayList<>(List.of(root)); while (!q.isEmpty()) { n++; q.addAll(evolvesTo.get(q.remove(0))); } return n; }
        static long trainingCost(double base, int rank) { return Math.round(base * Math.pow(rank + 1, 1.35) / 5) * 5; }
        static long lineCost(int root, int rank) { return trainingCost(LINE_BASE * RARITY_COST.get(rarity[root]) * (lineSize(root) > 1 ? 1 : 1.5), rank); }
        static int xpForLevel(int level) { return 10 + level * 6; }
        static double waveCoins(int wave) { return Math.min(40, 8 + wave * 1.2); }
        static int quota(int wave) { int q = 8 + wave * 3 + Math.max(0, wave - 20) * 2; return wave % 5 == 0 ? (int) Math.round(q * 0.6) : q; }

        /* ---------- fechas (Madrid) y sorteos deterministas: iguales que en data.js ---------- */
        static String today() { return java.time.LocalDate.now(ZONE).toString(); }
        static String yesterday() { return java.time.LocalDate.now(ZONE).minusDays(1).toString(); }
        static int[] isoWeek() {
            java.time.LocalDate d = java.time.LocalDate.now(ZONE);
            return new int[]{ d.get(java.time.temporal.IsoFields.WEEK_BASED_YEAR), d.get(java.time.temporal.IsoFields.WEEK_OF_WEEK_BASED_YEAR) };
        }
        static String weekKey() { int[] w = isoWeek(); return String.format("%d-W%02d", w[0], w[1]); }
        static Map<String, Object> weeklyRule() { int[] w = isoWeek(); List<Map<String, Object>> l = metaList("weekly"); return l.get((w[0] * 53 + w[1]) % l.size()); }
        static int textHash(String text) { int h = 0; for (int cp : text.codePoints().toArray()) h = h * 31 + cp; return h; }
        static List<Map<String, Object>> dailyMissions(String day) {
            List<Map<String, Object>> all = new ArrayList<>(metaList("missions"));
            int x = textHash("misiones:" + day) & 0x7fffffff;
            for (int i = all.size() - 1; i > 0; i--) {
                x = (x * 1103515245 + 12345) & 0x7fffffff;
                int j = x % (i + 1);
                Map<String, Object> t = all.get(i); all.set(i, all.get(j)); all.set(j, t);
            }
            return all.subList(0, (int) metaNum("missionsPerDay"));
        }
        static int maxWaves(String mode) { return mode.equals("challenge") ? CHALLENGE_WAVES : mode.equals("weekly") ? (int) metaNum("weeklyWaves") : Integer.MAX_VALUE; }
        static String runDifficulty(String mode, String chosen) { return mode.equals("daily") || mode.equals("weekly") ? "normal" : chosen; }

        /* Misiones del día: se reinician solas al cambiar de día */
        static Map<String, Object> missions(Map<String, Object> p) {
            Map<String, Object> m = map(p.get("missions"));
            if (!today().equals(m.get("day"))) {
                m = new LinkedHashMap<>();
                m.put("day", today()); m.put("progress", new LinkedHashMap<String, Object>()); m.put("claimed", new ArrayList<String>());
                p.put("missions", m);
            }
            return m;
        }
        /* Suma (o máximo, para las de "en una partida") al progreso de las misiones de hoy de un tipo */
        static void track(Map<String, Object> p, String kind, long value, boolean max, java.util.function.Predicate<Map<String, Object>> extra) {
            if (value <= 0) return;
            Map<String, Object> progress = map(missions(p).get("progress"));
            for (Map<String, Object> m : dailyMissions(today())) {
                if (!kind.equals(m.get("kind")) || (extra != null && !extra.test(m))) continue;
                String id = (String) m.get("id");
                long n = num(m.get("n"), 1), now = num(progress.get(id), 0);
                progress.put(id, Math.min(n, max ? Math.max(now, value) : now + value));
            }
        }

        /* ---------- lectura segura de valores JSON ---------- */
        static long num(Object v, long fallback) { return v instanceof Number n && Double.isFinite(n.doubleValue()) ? (long) Math.floor(n.doubleValue()) : fallback; }
        static int clampInt(long v, int lo, int hi) { return (int) Math.max(lo, Math.min(hi, v)); }
        @SuppressWarnings("unchecked") static Map<String, Object> map(Object v) { return v instanceof Map ? (Map<String, Object>) v : new LinkedHashMap<>(); }
        static List<Integer> ids(Object v) {
            List<Integer> out = new ArrayList<>();
            if (v instanceof Collection<?> c) for (Object o : c) { int id = (int) num(o, -1); if (validId(id) && !out.contains(id)) out.add(id); }
            return out;
        }
        @SuppressWarnings("unchecked") static List<Integer> list(Map<String, Object> p, String key) { return (List<Integer>) p.get(key); }
        static long coins(Map<String, Object> p) { return (Long) p.get("coins"); }
        static void addCoins(Map<String, Object> p, long amount) { p.put("coins", Math.max(0, coins(p) + amount)); }
        static Map<String, Object> stats(Map<String, Object> p) { return map(p.get("stats")); }
        static long stat(Map<String, Object> p, String key) { return num(stats(p).get(key), 0); }
        static void addStat(Map<String, Object> p, String key, long amount) { stats(p).put(key, stat(p, key) + amount); }
        static Map<String, Object> levels(Map<String, Object> p) { return map(p.get("levels")); }
        static int level(Map<String, Object> p, int id) { return clampInt(num(map(levels(p).get(String.valueOf(id))).get("level"), 1), 1, MAX_LEVEL); }
        static Map<String, Object> lines(Map<String, Object> p) { return map(map(p.get("training")).get("lines")); }

        static Map<String, Object> defaults() {
            Map<String, Object> p = new LinkedHashMap<>();
            List<Integer> starters = new ArrayList<>();
            for (int id : STARTERS) starters.add(id);
            p.put("collection", starters);
            p.put("team", new ArrayList<>(starters));
            p.put("coins", (long) START_COINS);
            p.put("bestWave", 0L);
            p.put("totalWaves", 0L);
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("difficulty", "normal"); s.put("mode", "challenge"); s.put("effects", true); s.put("sound", true);
            s.put("volume", 0.6); s.put("damageNumbers", true); s.put("showFps", false); s.put("shake", true); s.put("touch", "auto"); s.put("haptics", true);
            p.put("settings", s);
            p.put("levels", new LinkedHashMap<String, Object>());
            Map<String, Object> st = new LinkedHashMap<>();
            for (String k : List.of("runs", "wins", "kills", "bosses", "evolutions", "playTime", "synergy", "pulls")) st.put(k, 0L);
            p.put("stats", st);
            p.put("achievements", new ArrayList<String>());
            p.put("claimed", new ArrayList<String>());
            p.put("lastDaily", null);
            p.put("seenTutorial", false);
            p.put("recentPulls", new ArrayList<Integer>());
            Map<String, Object> training = new LinkedHashMap<>();
            training.put("lines", new LinkedHashMap<String, Object>());
            p.put("training", training);
            Map<String, Object> streak = new LinkedHashMap<>();
            streak.put("count", 0L); streak.put("last", null);
            p.put("streak", streak);
            p.put("trainerXp", 0L);
            p.put("shiny", new ArrayList<Integer>());
            p.put("dexClaimed", new ArrayList<String>());
            Map<String, Object> weekly = new LinkedHashMap<>();
            weekly.put("week", ""); weekly.put("done", false);
            p.put("weekly", weekly);
            Map<String, Object> missions = new LinkedHashMap<>();
            missions.put("day", ""); missions.put("progress", new LinkedHashMap<String, Object>()); missions.put("claimed", new ArrayList<String>());
            p.put("missions", missions);
            return p;
        }

        /* Limpia un guardado (también los antiguos, que escribía el navegador) */
        static Map<String, Object> normalize(Map<String, Object> saved) {
            Map<String, Object> p = defaults();
            if (saved == null || saved.isEmpty()) return p;
            List<Integer> collection = ids(saved.get("collection"));
            if (!collection.isEmpty()) p.put("collection", collection);
            List<Integer> team = new ArrayList<>();
            for (int id : ids(saved.get("team"))) if (list(p, "collection").contains(id) && team.size() < TEAM_SIZE) team.add(id);
            if (team.isEmpty()) team.add(list(p, "collection").get(0));
            p.put("team", team);
            p.put("coins", Math.max(0, num(saved.get("coins"), START_COINS)));
            p.put("bestWave", Math.max(0, num(saved.get("bestWave"), 0)));
            p.put("totalWaves", Math.max(0, num(saved.get("totalWaves"), 0)));
            applySettings(map(p.get("settings")), map(saved.get("settings")));
            Map<String, Object> levels = levels(p);
            map(saved.get("levels")).forEach((k, v) -> {
                int id = (int) num(parseLong(k), -1);
                if (!validId(id)) return;
                Map<String, Object> e = new LinkedHashMap<>();
                e.put("level", (long) clampInt(num(map(v).get("level"), 1), 1, MAX_LEVEL));
                e.put("xp", Math.max(0, num(map(v).get("xp"), 0)));
                levels.put(String.valueOf(id), e);
            });
            Map<String, Object> stats = stats(p);
            map(saved.get("stats")).forEach((k, v) -> { if (stats.containsKey(k)) stats.put(k, Math.max(0, num(v, 0))); });
            List<String> achievements = new ArrayList<>();
            if (saved.get("achievements") instanceof Collection<?> c) for (Object o : c) if (o instanceof String s && ACHIEVEMENT_IDS.contains(s) && !achievements.contains(s)) achievements.add(s);
            p.put("achievements", achievements);
            List<String> claimed = new ArrayList<>();
            if (saved.get("claimed") instanceof Collection<?> c) { for (Object o : c) if (o instanceof String s && achievements.contains(s) && !claimed.contains(s)) claimed.add(s); }
            else claimed.addAll(achievements);   // antes las fichas de los logros se daban al conseguirlos
            p.put("claimed", claimed);
            p.put("lastDaily", saved.get("lastDaily") instanceof String s && s.matches("\\d{4}-\\d{2}-\\d{2}") ? s : null);
            p.put("seenTutorial", Boolean.TRUE.equals(saved.get("seenTutorial")));
            List<Integer> recent = ids(saved.get("recentPulls"));
            p.put("recentPulls", new ArrayList<>(recent.subList(0, Math.min(12, recent.size()))));
            Map<String, Object> tr = map(saved.get("training"));
            Map<String, Object> lines = lines(p);
            map(tr.get("lines")).forEach((k, v) -> {
                int id = (int) num(parseLong(k), -1);
                long r = num(v, 0);
                if (validId(id) && r > 0) lines.put(String.valueOf(lineRoot(id)), (long) clampInt(r, 0, LINE_MAX));
            });
            /* Formatos anteriores: daño por Pokémon → su línea; mejoras del entrenador → se devuelven las fichas */
            map(tr.get("mons")).forEach((k, v) -> {
                int id = (int) num(parseLong(k), -1);
                long r = num(v, 0);
                if (!validId(id) || r <= 0) return;
                String root = String.valueOf(lineRoot(id));
                lines.put(root, (long) clampInt(Math.max(num(lines.get(root), 0), r), 0, LINE_MAX));
            });
            map(tr.get("trainer")).forEach((k, v) -> {
                Integer base = LEGACY_TRAINER_BASE.get(k);
                if (base != null) for (int i = 0; i < Math.min(10, num(v, 0)); i++) addCoins(p, trainingCost(base, i));
            });
            Map<String, Object> st = map(saved.get("streak"));
            Map<String, Object> streak = map(p.get("streak"));
            streak.put("count", (long) clampInt(num(st.get("count"), 0), 0, 1_000_000));
            streak.put("last", st.get("last") instanceof String s && s.matches("\\d{4}-\\d{2}-\\d{2}") ? s : null);
            p.put("trainerXp", Math.max(0, num(saved.get("trainerXp"), 0)));
            List<Integer> shiny = new ArrayList<>();
            for (int id : ids(saved.get("shiny"))) if (list(p, "collection").contains(id)) shiny.add(id);
            p.put("shiny", shiny);
            List<String> dexClaimed = new ArrayList<>();
            if (saved.get("dexClaimed") instanceof Collection<?> c) for (Object o : c) if (o instanceof String s && metaById("dexGoals", s) != null && !dexClaimed.contains(s)) dexClaimed.add(s);
            p.put("dexClaimed", dexClaimed);
            Map<String, Object> wk = map(saved.get("weekly"));
            Map<String, Object> weekly = map(p.get("weekly"));
            weekly.put("week", wk.get("week") instanceof String s ? s : "");
            weekly.put("done", Boolean.TRUE.equals(wk.get("done")));
            Map<String, Object> ms = map(saved.get("missions"));
            if (today().equals(ms.get("day"))) {
                Map<String, Object> missions = map(p.get("missions"));
                missions.put("day", ms.get("day"));
                Map<String, Object> progress = map(missions.get("progress"));
                map(ms.get("progress")).forEach((k, v) -> { Map<String, Object> m = metaById("missions", k); if (m != null) progress.put(k, (long) clampInt(num(v, 0), 0, (int) num(m.get("n"), 1))); });
                @SuppressWarnings("unchecked") List<String> claimedM = (List<String>) missions.get("claimed");
                if (ms.get("claimed") instanceof Collection<?> c) for (Object o : c) if (o instanceof String s && metaById("missions", s) != null && !claimedM.contains(s)) claimedM.add(s);
            }
            return p;
        }
        static Object parseLong(String s) { try { return Long.parseLong(s); } catch (NumberFormatException e) { return null; } }

        static void applySettings(Map<String, Object> target, Map<String, Object> in) {
            if (in.get("difficulty") instanceof String d && REWARD.containsKey(d)) target.put("difficulty", d);
            if (in.get("mode") instanceof String m && Set.of("challenge", "endless", "daily", "weekly").contains(m)) target.put("mode", m);
            for (String k : BOOL_SETTINGS) if (in.get(k) instanceof Boolean b) target.put(k, b);
            if (in.get("volume") instanceof Number n && Double.isFinite(n.doubleValue())) target.put("volume", Math.max(0, Math.min(1, n.doubleValue())));
            if (in.get("touch") instanceof String t && Set.of("auto", "on", "off").contains(t)) target.put("touch", t);
        }

        /* ---------- logros ---------- */
        record Achievement(String id, int reward, java.util.function.Predicate<Map<String, Object>> check) { }
        static final List<Achievement> ACHIEVEMENTS = List.of(
            new Achievement("first-run", 50, p -> stat(p, "runs") >= 1),
            new Achievement("wave-5", 60, p -> num(p.get("bestWave"), 0) >= 5),
            new Achievement("wave-10", 100, p -> num(p.get("bestWave"), 0) >= 10),
            new Achievement("challenge", 300, p -> stat(p, "wins") >= 1),
            new Achievement("wave-30", 400, p -> num(p.get("bestWave"), 0) >= 30),
            new Achievement("kills-100", 80, p -> stat(p, "kills") >= 100),
            new Achievement("kills-1000", 250, p -> stat(p, "kills") >= 1000),
            new Achievement("bosses-3", 150, p -> stat(p, "bosses") >= 3),
            new Achievement("dex-20", 100, p -> list(p, "collection").size() >= 20),
            new Achievement("dex-75", 300, p -> list(p, "collection").size() >= 75),
            new Achievement("dex-151", 1000, p -> list(p, "collection").size() >= dexSize),
            new Achievement("legendary", 150, p -> list(p, "collection").stream().anyMatch(id -> rarity[id].equals("legendary"))),
            new Achievement("evolve", 80, p -> stat(p, "evolutions") >= 1),
            new Achievement("level-20", 150, p -> levels(p).values().stream().anyMatch(v -> num(map(v).get("level"), 1) >= 20)),
            new Achievement("full-team", 60, p -> stat(p, "synergy") >= 3)
        );
        static final Set<String> ACHIEVEMENT_IDS = new java.util.HashSet<>();
        static { ACHIEVEMENTS.forEach(a -> ACHIEVEMENT_IDS.add(a.id())); }

        /* Desbloquea los logros cumplidos (las fichas se reclaman aparte) */
        @SuppressWarnings("unchecked")
        static List<String> unlock(Map<String, Object> p) {
            List<String> have = (List<String>) p.get("achievements"), fresh = new ArrayList<>();
            for (Achievement a : ACHIEVEMENTS) if (!have.contains(a.id()) && a.check().test(p)) { have.add(a.id()); fresh.add(a.id()); }
            return fresh;
        }

        static Map<String, Object> grantXp(Map<String, Object> p, int id, long amount) {
            Map<String, Object> e = map(levels(p).get(String.valueOf(id)));
            int lvl = level(p, id), start = lvl;
            long xp = Math.max(0, num(e.get("xp"), 0)) + Math.max(0, amount);
            while (lvl < MAX_LEVEL && xp >= xpForLevel(lvl)) { xp -= xpForLevel(lvl); lvl++; }
            if (lvl >= MAX_LEVEL) xp = 0;
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("level", (long) lvl);
            out.put("xp", xp);
            levels(p).put(String.valueOf(id), out);
            Map<String, Object> gain = new LinkedHashMap<>();
            gain.put("id", id); gain.put("xp", amount); gain.put("from", start); gain.put("to", lvl);
            return gain;
        }

        /* ---------- partidas en curso (en memoria: un reinicio del servidor las cierra) ---------- */
        static final class Run {
            String id, mode, difficulty, day = "";
            List<Integer> team;
            long started, lastWave;
            int wave, kills;
            long coins;
        }
        static final Map<String, Run> RUNS = new ConcurrentHashMap<>();

        /* Las partidas en curso se guardan en data/partidas.json: sobreviven a un reinicio */
        static Map<String, Object> runsToJson() {
            Map<String, Object> out = new LinkedHashMap<>();
            RUNS.forEach((k, r) -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", r.id); m.put("day", r.day); m.put("mode", r.mode); m.put("difficulty", r.difficulty); m.put("team", r.team);
                m.put("started", r.started); m.put("lastWave", r.lastWave); m.put("wave", r.wave); m.put("kills", r.kills); m.put("coins", r.coins);
                out.put(k, m);
            });
            return out;
        }
        static void loadRuns(Map<String, Object> saved) {
            long dayAgo = System.currentTimeMillis() - 24L * 3600 * 1000;
            saved.forEach((k, v) -> {
                Map<String, Object> m = map(v);
                Run r = new Run();
                r.id = String.valueOf(m.get("id")); r.day = String.valueOf(m.getOrDefault("day", "")); r.mode = String.valueOf(m.get("mode")); r.difficulty = String.valueOf(m.get("difficulty"));
                r.team = ids(m.get("team")); r.started = num(m.get("started"), 0); r.lastWave = num(m.get("lastWave"), 0);
                r.wave = (int) num(m.get("wave"), 0); r.kills = (int) num(m.get("kills"), 0); r.coins = num(m.get("coins"), 0);
                if (r.lastWave > dayAgo && !r.team.isEmpty() && REWARD.containsKey(r.difficulty)) RUNS.put(k, r);   // las abandonadas hace más de un día se descartan
            });
        }
        static final double MIN_SECONDS_PER_ENEMY = 0.08;   // aparecen como mucho 3 enemigos cada 0,28 s

        static Run run(String key, Map<String, Object> body) {
            Run r = RUNS.get(key);
            if (r != null && !r.id.equals(str(body, "runId"))) throw new ApiError(409, "Esta partida ya no cuenta: has empezado otra en otro dispositivo o pestaña.");
            if (r == null) throw new ApiError(409, "Esta partida ya no está activa en el servidor.");
            return r;
        }
        static double coinMult(Run r, Map<String, Object> body) {
            return REWARD.get(r.difficulty) * (1 + FORTUNE_STEP * clampInt(num(body.get("fortune"), 0), 0, FORTUNE_MAX));
        }

        /* ---------- acciones ---------- */
        static Map<String, Object> act(String key, String action, Map<String, Object> body, Map<String, Object> p) {
            Map<String, Object> out = new LinkedHashMap<>();
            @SuppressWarnings("unchecked") List<String> claimed = (List<String>) p.get("claimed");
            @SuppressWarnings("unchecked") List<String> achievements = (List<String>) p.get("achievements");
            List<Integer> collection = list(p, "collection");
            switch (action) {
                case "settings" -> {
                    applySettings(map(p.get("settings")), map(body.get("settings")));
                    if (Boolean.TRUE.equals(body.get("seenTutorial"))) p.put("seenTutorial", true);
                }
                case "team" -> {
                    List<Integer> team = ids(body.get("team"));
                    if (team.isEmpty() || team.size() > TEAM_SIZE || !collection.containsAll(team)) throw new ApiError(400, "Equipo no válido.");
                    p.put("team", team);
                }
                case "daily" -> {
                    String today = today();
                    if (today.equals(p.get("lastDaily"))) throw new ApiError(409, "Ya recogiste la recompensa de hoy.");
                    /* Racha: sube si volviste ayer; si fallaste días, solo retrocede un paso (nunca se pierde entera) */
                    Map<String, Object> streak = map(p.get("streak"));
                    long count = num(streak.get("count"), 0);
                    count = yesterday().equals(streak.get("last")) ? count + 1 : Math.max(1, count);
                    streak.put("count", count); streak.put("last", today);
                    p.put("lastDaily", today);
                    @SuppressWarnings("unchecked") List<Object> table = (List<Object>) META.get("streak");
                    int day = (int) ((count - 1) % table.size());
                    long amount = num(table.get(day), 0);
                    if (amount == 0 && collection.size() < dexSize) {   // último día del ciclo: invocación gratis
                        int id = roll(collection);
                        collection.add(id);
                        if (list(p, "team").size() < TEAM_SIZE) list(p, "team").add(id);
                        boolean shiny = RNG.nextInt((int) metaNum("shinyChance")) == 0;
                        if (shiny) list(p, "shiny").add(id);
                        out.put("results", List.of(id));
                        out.put("shiny", shiny ? List.of(id) : List.of());
                        addStat(p, "pulls", 1);
                        track(p, "pulls", 1, false, null);
                    } else addCoins(p, amount == 0 ? GACHA_COST : amount);
                    out.put("amount", amount == 0 && out.containsKey("results") ? 0 : amount == 0 ? GACHA_COST : amount);
                    out.put("streak", count);
                }
                case "gacha" -> {
                    int count = (int) num(body.get("count"), 1);
                    if (count != 1 && count != GACHA_MULTI) throw new ApiError(400, "Invocación no válida.");
                    long cost = count == 1 ? GACHA_COST : GACHA_MULTI_COST;
                    if (coins(p) < cost) throw new ApiError(409, "Necesitas " + cost + " fichas.");
                    if (dexSize - collection.size() < count) throw new ApiError(409, "No quedan suficientes Pokémon por descubrir.");
                    addCoins(p, -cost);
                    List<Integer> results = new ArrayList<>();
                    List<Integer> shinyNow = new ArrayList<>();
                    for (int i = 0; i < count; i++) {
                        int id = roll(collection);
                        collection.add(id);
                        results.add(id);
                        if (RNG.nextInt((int) metaNum("shinyChance")) == 0) { list(p, "shiny").add(id); shinyNow.add(id); }
                    }
                    out.put("shiny", shinyNow);
                    track(p, "pulls", count, false, null);
                    List<Integer> team = list(p, "team");
                    for (int id : results) if (team.size() < TEAM_SIZE && !team.contains(id)) team.add(id);
                    List<Integer> recent = new ArrayList<>(results);
                    java.util.Collections.reverse(recent);
                    recent.addAll(list(p, "recentPulls"));
                    p.put("recentPulls", new ArrayList<>(recent.subList(0, Math.min(12, recent.size()))));
                    addStat(p, "pulls", results.size());
                    out.put("results", results);
                }
                case "evolve" -> {
                    int from = (int) num(body.get("from"), -1), to = (int) num(body.get("to"), -1);
                    if (!validId(from) || !validId(to) || !collection.contains(from) || collection.contains(to) || !evolvesTo.get(from).contains(to)) throw new ApiError(400, "Evolución no válida.");
                    if (level(p, from) < evolveLevel(from)) throw new ApiError(409, "Todavía no tiene el nivel para evolucionar.");
                    collection.add(to);
                    Map<String, Object> e = new LinkedHashMap<>();
                    e.put("level", (long) level(p, from)); e.put("xp", 0L);
                    levels(p).put(String.valueOf(to), e);
                    List<Integer> team = list(p, "team");
                    int i = team.indexOf(from);
                    if (i >= 0) team.set(i, to);
                    addStat(p, "evolutions", 1);
                }
                case "train" -> {
                    int root = (int) num(body.get("root"), -1);
                    if (!validId(root) || lineRoot(root) != root || collection.stream().noneMatch(id -> lineRoot(id) == root)) throw new ApiError(400, "Línea no válida.");
                    int rank = (int) num(lines(p).get(String.valueOf(root)), 0);
                    if (rank >= LINE_MAX) throw new ApiError(409, "Esa línea ya está al máximo.");
                    long cost = lineCost(root, rank);
                    if (coins(p) < cost) throw new ApiError(409, "Necesitas " + cost + " fichas.");
                    addCoins(p, -cost);
                    lines(p).put(String.valueOf(root), (long) rank + 1);
                }
                case "claim" -> {
                    String which = str(body, "id");
                    long total = 0;
                    for (Achievement a : ACHIEVEMENTS) {
                        if (!achievements.contains(a.id()) || claimed.contains(a.id()) || !(which.equals("all") || which.equals(a.id()))) continue;
                        claimed.add(a.id());
                        total += a.reward();
                    }
                    addCoins(p, total);
                    out.put("amount", total);
                }
                case "mission-claim" -> {
                    String id = str(body, "id");
                    Map<String, Object> ms = missions(p);
                    @SuppressWarnings("unchecked") List<String> done = (List<String>) ms.get("claimed");
                    long total = 0;
                    for (Map<String, Object> m : dailyMissions(today())) {
                        String mid = (String) m.get("id");
                        if (!(id.equals("all") || id.equals(mid)) || done.contains(mid) || num(map(ms.get("progress")).get(mid), 0) < num(m.get("n"), 1)) continue;
                        done.add(mid);
                        total += num(m.get("reward"), 0);
                    }
                    addCoins(p, total);
                    out.put("amount", total);
                }
                case "dex-claim" -> {
                    String id = str(body, "id");
                    @SuppressWarnings("unchecked") List<String> done = (List<String>) p.get("dexClaimed");
                    long total = 0;
                    for (Map<String, Object> g : metaList("dexGoals")) {
                        String gid = (String) g.get("id");
                        if (!(id.equals("all") || id.equals(gid)) || done.contains(gid) || !goalDone(g, collection)) continue;
                        done.add(gid);
                        total += num(g.get("reward"), 0);
                    }
                    addCoins(p, total);
                    out.put("amount", total);
                }
                case "reset" -> {
                    Map<String, Object> fresh = defaults();
                    fresh.put("settings", p.get("settings"));
                    fresh.put("seenTutorial", true);
                    p.clear();
                    p.putAll(fresh);
                    RUNS.remove(key);
                }
                case "run-start" -> {
                    Run r = new Run();
                    r.id = randomB64(16);
                    r.mode = (String) map(p.get("settings")).get("mode");
                    r.difficulty = runDifficulty(r.mode, (String) map(p.get("settings")).get("difficulty"));
                    r.day = today();
                    r.team = new ArrayList<>(list(p, "team"));
                    r.started = r.lastWave = System.currentTimeMillis();
                    RUNS.put(key, r);
                    out.put("runId", r.id);
                }
                case "run-wave" -> {
                    Run r = run(key, body);
                    int wave = (int) num(body.get("wave"), -1);
                    if (wave != r.wave + 1) throw new ApiError(409, "Oleada fuera de orden.");
                    if (wave > maxWaves(r.mode)) throw new ApiError(409, "Este reto ya terminó.");
                    long nowMs = System.currentTimeMillis();
                    int q = quota(wave);
                    if (nowMs - r.lastWave < q * MIN_SECONDS_PER_ENEMY * 1000) throw new ApiError(409, "Oleada demasiado rápida.");
                    int kills = clampInt(num(body.get("kills"), 0), 0, q + 1);
                    double mult = coinMult(r, body);
                    long pickupCap = Math.round(((wave % 5 == 0 ? 25 : 0) + 3 * Math.ceil(q * 0.25)) * mult);
                    long earned = Math.round(waveCoins(wave) * mult) + clampInt(num(body.get("pickups"), 0), 0, (int) pickupCap);
                    r.wave = wave;
                    r.kills += kills;
                    r.coins += earned;
                    r.lastWave = nowMs;
                    addCoins(p, earned);
                    p.put("totalWaves", num(p.get("totalWaves"), 0) + 1);
                    p.put("bestWave", Math.max(num(p.get("bestWave"), 0), wave));
                    out.put("earned", earned);
                }
                case "run-finish" -> {
                    Run r = run(key, body);
                    RUNS.remove(key);
                    boolean victory = Boolean.TRUE.equals(body.get("victory")) && r.wave >= maxWaves(r.mode);
                    boolean abandoned = !victory && Boolean.TRUE.equals(body.get("abandoned"));
                    int reached = r.wave;
                    int lastKills = clampInt(num(body.get("kills"), 0), 0, quota(r.wave + 1) + 1);
                    int totalKills = r.kills + (victory ? 0 : lastKills);
                    long bonus = Math.round((victory ? END_VICTORY : abandoned ? 0 : Math.max(10, reached * END_PER_WAVE)) * coinMult(r, body));
                    addCoins(p, bonus);
                    p.put("bestWave", Math.max(num(p.get("bestWave"), 0), reached));
                    addStat(p, "runs", 1);
                    addStat(p, "kills", totalKills);
                    addStat(p, "bosses", Math.min(reached / 5, clampInt(num(body.get("bosses"), 0), 0, reached)));
                    addStat(p, "playTime", Math.min((System.currentTimeMillis() - r.started) / 1000, Math.max(0, num(body.get("time"), 0))));
                    stats(p).put("synergy", Math.max(stat(p, "synergy"), clampInt(num(body.get("synergy"), 0), 0, TEAM_SIZE)));
                    if (victory && r.mode.equals("challenge")) addStat(p, "wins", 1);
                    long bosses = Math.min(reached / 5, clampInt(num(body.get("bosses"), 0), 0, reached));
                    /* Reto semanal: premio la primera vez que se supera cada semana */
                    Map<String, Object> weekly = map(p.get("weekly"));
                    if (!weekKey().equals(weekly.get("week"))) { weekly.put("week", weekKey()); weekly.put("done", false); }
                    if (victory && r.mode.equals("weekly") && !Boolean.TRUE.equals(weekly.get("done"))) {
                        weekly.put("done", true);
                        addCoins(p, metaNum("weeklyReward"));
                        out.put("weeklyReward", metaNum("weeklyReward"));
                    }
                    /* Nivel del entrenador */
                    if (!abandoned) {
                        Map<String, Object> tr = map(META.get("trainer"));
                        p.put("trainerXp", num(p.get("trainerXp"), 0) + reached * num(tr.get("perWave"), 0) + Math.min(totalKills, reached * 40L) * num(tr.get("perKill"), 0));
                    }
                    /* Misiones del día (solo valen las partidas de hoy) */
                    if (r.day.equals(today()) && !(abandoned && reached == 0)) {
                        int merges = clampInt(num(body.get("merges"), 0), 0, 40), stars = clampInt(num(body.get("stars"), 0), 0, 8);
                        boolean mono = monoType(r.team);
                        track(p, "wave", reached, true, m -> m.get("diff") == null || r.difficulty.equals(m.get("diff")));
                        track(p, "kills", totalKills, true, null);
                        track(p, "killsDay", totalKills, false, null);
                        track(p, "runs", 1, false, null);
                        track(p, "boss", bosses, false, null);
                        track(p, "merges", merges, true, null);
                        track(p, "stars", stars, true, null);
                        track(p, "mode", 1, false, m -> r.mode.equals(m.get("mode")));
                        if (mono) track(p, "mono", reached, true, null);
                    }
                    /* Clasificaciones: semanal (Sin límite) y semilla del día */
                    if (!abandoned || reached > 0) {
                        String board = r.mode.equals("endless") ? "week:" + weekKey() : r.mode.equals("daily") && r.day.equals(today()) ? "day:" + r.day : null;
                        if (board != null) rank(board, key, reached, totalKills, r, body);
                    }
                    /* Experiencia: solo para Pokémon del equipo con el que empezó la partida */
                    Map<Integer, Integer> killsBy = new LinkedHashMap<>();
                    if (body.get("owners") instanceof Collection<?> c) for (Object o : c) {
                        int id = (int) num(map(o).get("id"), -1);
                        if (r.team.contains(id)) killsBy.merge(id, clampInt(num(map(o).get("kills"), 0), 0, totalKills), Integer::sum);
                    }
                    if (killsBy.isEmpty()) killsBy.put(r.team.get(0), 0);
                    List<Object> gains = new ArrayList<>();
                    killsBy.forEach((id, k) -> {
                        long xp = abandoned ? 0 : Math.round(reached * 4 + Math.min(k, totalKills) * 1.2 + (victory ? 30 : 0));
                        if (collection.contains(id)) gains.add(grantXp(p, id, xp));
                    });
                    out.put("gains", gains);
                    out.put("victory", victory);
                    out.put("reached", reached);
                    out.put("coins", r.coins + bonus);
                }
                default -> throw new ApiError(404, "Acción no encontrada.");
            }
            out.put("unlocked", unlock(p));
            return out;
        }

        static boolean goalDone(Map<String, Object> g, List<Integer> collection) {
            if (g.get("ids") instanceof Collection<?> c) { for (Object o : c) if (!collection.contains((int) num(o, -1))) return false; return true; }
            if (g.get("type") instanceof String t) { for (int id = 1; id <= dexSize; id++) if (types.get(id).contains(t) && !collection.contains(id)) return false; return true; }
            return collection.size() >= num(g.get("count"), Long.MAX_VALUE);
        }
        static boolean monoType(List<Integer> team) {
            if (team.size() < 2) return false;
            for (String t : types.get(team.get(0))) if (team.stream().allMatch(id -> types.get(id).contains(t))) return true;
            return false;
        }

        /* Clasificación: se guarda la mejor partida de cada jugador por tablero */
        static final Map<String, Object> BOARDS = new ConcurrentHashMap<>();
        static final Set<String> UPGRADE_IDS = Set.of("damage", "haste", "health", "armor", "regen", "move", "range", "crit", "magnet", "dash", "fortune");
        @SuppressWarnings("unchecked")
        static void rank(String board, String key, int wave, int kills, Run r, Map<String, Object> body) {
            Map<String, Object> entries = (Map<String, Object>) BOARDS.computeIfAbsent(board, k -> new LinkedHashMap<String, Object>());
            Map<String, Object> old = map(entries.get(key));
            if (num(old.get("wave"), -1) > wave || (num(old.get("wave"), -1) == wave && num(old.get("kills"), 0) >= kills)) return;
            /* Equipo final (solo para mostrarlo): Pokémon de las líneas con las que empezó, ★ 0-2 */
            Set<Integer> roots = new java.util.HashSet<>();
            r.team.forEach(id -> roots.add(lineRoot(id)));
            List<Object> team = new ArrayList<>();
            if (body.get("members") instanceof Collection<?> c) for (Object o : c) {
                int id = (int) num(map(o).get("id"), -1);
                if (validId(id) && roots.contains(lineRoot(id)) && team.size() < TEAM_SIZE + 1) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", id); m.put("stars", (long) clampInt(num(map(o).get("stars"), 0), 0, 2));
                    team.add(m);
                }
            }
            Map<String, Object> ups = new LinkedHashMap<>();
            map(body.get("upgrades")).forEach((k, v) -> { if (UPGRADE_IDS.contains(k)) ups.put(k, (long) clampInt(num(v, 0), 0, 10)); });
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("name", user(key) != null ? user(key).get("username") : key);
            e.put("wave", (long) wave); e.put("kills", (long) kills); e.put("difficulty", r.difficulty);
            e.put("team", team); e.put("upgrades", ups); e.put("at", now());
            entries.put(key, e);
            /* Solo se guardan los tableros recientes */
            List<String> keys = new ArrayList<>(BOARDS.keySet());
            keys.stream().filter(k -> k.startsWith("week:")).sorted(java.util.Comparator.reverseOrder()).skip(6).forEach(BOARDS::remove);
            keys.stream().filter(k -> k.startsWith("day:")).sorted(java.util.Comparator.reverseOrder()).skip(14).forEach(BOARDS::remove);
        }
        @SuppressWarnings("unchecked")
        static List<Object> top(String board, int limit) {
            List<Map<String, Object>> list = new ArrayList<>();
            map(BOARDS.get(board)).values().forEach(v -> list.add((Map<String, Object>) v));
            list.sort((a, b) -> num(a.get("wave"), 0) != num(b.get("wave"), 0) ? Long.compare(num(b.get("wave"), 0), num(a.get("wave"), 0)) : Long.compare(num(b.get("kills"), 0), num(a.get("kills"), 0)));
            return new ArrayList<>(list.subList(0, Math.min(limit, list.size())));
        }

        /* Gacha con la suerte del servidor: rareza por peso y luego un Pokémon que no tengas */
        static int roll(List<Integer> owned) {
            List<String> present = new ArrayList<>();
            for (String r : RARITY_ORDER) for (int id = 1; id <= dexSize; id++) if (!owned.contains(id) && rarity[id].equals(r)) { present.add(r); break; }
            int total = present.stream().mapToInt(WEIGHT::get).sum();
            double ticket = RNG.nextDouble() * total;
            String chosen = present.get(present.size() - 1);
            for (String r : present) { if ((ticket -= WEIGHT.get(r)) <= 0) { chosen = r; break; } }
            List<Integer> pool = new ArrayList<>();
            for (int id = 1; id <= dexSize; id++) if (!owned.contains(id) && rarity[id].equals(chosen)) pool.add(id);
            return pool.get(RNG.nextInt(pool.size()));
        }
    }

    static Map<String, Object> loadProfile(String key) {
        Path file = saveFile(key);
        return Game.normalize(Files.exists(file) ? readMap(file) : null);
    }

    /* ======================================================================
       Consola del administrador (la ventana negra del servidor)
       Solo la usa quien tiene acceso al ordenador del servidor: no hay ninguna
       ruta web para esto. Los cambios se escriben directamente en el guardado,
       así que no pasan por las comprobaciones del juego.
       ====================================================================== */
    static void checkBan(Map<String, Object> u) {
        if (u.get("banned") instanceof String reason) throw new ApiError(403, "Tu cuenta está baneada" + (reason.isEmpty() ? "." : ": " + reason));
    }

    static void console() {
        java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(System.in, StandardCharsets.UTF_8));
        System.out.println("  Consola lista. Escribe 'ayuda' para ver los comandos.");
        while (true) {
            String line;
            try { line = in.readLine(); } catch (IOException e) { return; }
            if (line == null) return;   // sin consola (servicio en segundo plano)
            line = line.trim();
            if (line.isEmpty()) continue;
            try { System.out.println("  " + command(line.split("\\s+", 4)).replace("\n", "\n  ")); }
            catch (ApiError e) { System.out.println("  Error: " + e.getMessage()); }
            catch (NumberFormatException e) { System.out.println("  Error: eso no es un número."); }
            catch (Exception e) { System.out.println("  Error: " + e); }
        }
    }

    static String command(String[] a) throws IOException {
        String cmd = a[0].toLowerCase();
        if (cmd.equals("ayuda")) return String.join("\n",
            "usuarios                         lista las cuentas",
            "copia                            hace ahora una copia de seguridad",
            "perfil <nombre>                  fichas, Pokémon y estado de una cuenta",
            "banear <nombre> [motivo]         impide entrar y cierra sus sesiones",
            "desbanear <nombre>",
            "fichas <nombre> <cantidad>       suma fichas (negativo para quitar)",
            "pokemon <nombre> <número|todos>  da un Pokémon (o los 151)",
            "nivel <nombre> <número> <nivel>  pone el nivel de un Pokémon que tenga (1-30)");
        synchronized (LOCK) {
            if (cmd.equals("copia")) return "Copia guardada en " + backup();
            if (cmd.equals("usuarios")) {
                StringBuilder sb = new StringBuilder(users.size() + " cuentas:");
                users.forEach((k, v) -> { Map<String, Object> u = user(k); sb.append("\n").append(u.get("username")).append(" (").append(u.get("role")).append(")").append(u.get("banned") != null ? " BANEADA" : ""); });
                return sb.toString();
            }
            if (!Set.of("perfil", "banear", "desbanear", "fichas", "pokemon", "nivel").contains(cmd)) throw new ApiError(404, "Comando desconocido. Escribe 'ayuda'.");
            if (a.length < 2) throw new ApiError(400, "Falta el nombre. Escribe 'ayuda'.");
            String key = a[1].toLowerCase();
            Map<String, Object> u = user(key);
            if (u == null) throw new ApiError(404, "No existe la cuenta " + a[1] + ".");
            String name = (String) u.get("username");
            switch (cmd) {
                case "banear" -> {
                    if (key.equals(ADMIN_KEY)) throw new ApiError(400, "El administrador principal no se puede banear.");
                    String reason = a.length > 2 ? String.join(" ", java.util.Arrays.copyOfRange(a, 2, a.length)) : "";
                    u.put("banned", reason);
                    writeUsers();
                    removeSessionsOf(key, null);
                    writeSessions();
                    Game.RUNS.remove(key);
                    writeRuns();
                    return name + " baneado" + (reason.isEmpty() ? "." : " (" + reason + ").");
                }
                case "desbanear" -> {
                    if (u.remove("banned") == null) return name + " no estaba baneado.";
                    writeUsers();
                    return name + " desbaneado.";
                }
            }
            Map<String, Object> p = loadProfile(key);
            List<Integer> collection = Game.list(p, "collection");
            String result;
            switch (cmd) {
                case "perfil" -> {
                    return name + ": " + Game.coins(p) + " fichas, " + collection.size() + "/" + Game.dexSize + " Pokémon, mejor oleada " + p.get("bestWave")
                        + (u.get("banned") != null ? ", BANEADO" : "");
                }
                case "fichas" -> {
                    long amount = Long.parseLong(arg(a, 2));
                    Game.addCoins(p, amount);
                    result = name + " tiene ahora " + Game.coins(p) + " fichas.";
                }
                case "pokemon" -> {
                    int added = 0;
                    if (arg(a, 2).equalsIgnoreCase("todos")) {
                        for (int id = 1; id <= Game.dexSize; id++) if (!collection.contains(id)) { collection.add(id); added++; }
                    } else {
                        int id = Integer.parseInt(arg(a, 2));
                        if (!Game.validId(id)) throw new ApiError(400, "Número de Pokémon no válido (1-" + Game.dexSize + ").");
                        if (!collection.contains(id)) { collection.add(id); added++; }
                    }
                    result = name + " recibe " + added + " Pokémon nuevos (" + collection.size() + "/" + Game.dexSize + ").";
                }
                case "nivel" -> {
                    int id = Integer.parseInt(arg(a, 2));
                    int level = Integer.parseInt(arg(a, 3));
                    if (!collection.contains(id)) throw new ApiError(400, name + " no tiene ese Pokémon.");
                    if (level < 1 || level > Game.MAX_LEVEL) throw new ApiError(400, "El nivel va de 1 a " + Game.MAX_LEVEL + ".");
                    Map<String, Object> e = new LinkedHashMap<>();
                    e.put("level", (long) level); e.put("xp", 0L);
                    Game.levels(p).put(String.valueOf(id), e);
                    result = "Pokémon " + id + " de " + name + " a nivel " + level + ".";
                }
                default -> throw new ApiError(404, "Comando desconocido. Escribe 'ayuda'.");
            }
            Game.unlock(p);
            writeAtomic(saveFile(key), Json.write(p));
            log("Consola: " + String.join(" ", a));
            return result + " Lo verá al hacer su siguiente acción o al recargar.";
        }
    }

    static void writeRuns() throws IOException { writeAtomic(runsFile, Json.write(Game.runsToJson())); }
    static void writeBoards() throws IOException { writeAtomic(boardsFile, Json.write(Game.BOARDS)); }

    /* GET /api/ranking?board=week|day : los 20 mejores de esta semana (Sin límite) o de la semilla de hoy */
    static void ranking(HttpExchange ex) throws IOException {
        String self = requireUser(ex);
        String query = ex.getRequestURI().getQuery();
        boolean day = query != null && query.contains("board=day");
        Map<String, Object> out = new LinkedHashMap<>();
        synchronized (LOCK) {
            String board = day ? "day:" + Game.today() : "week:" + Game.weekKey();
            out.put("board", board);
            out.put("entries", Game.top(board, 20));
            out.put("me", Game.map(Game.BOARDS.get(board)).get(self));
            out.put("weekly", Game.weeklyRule());
        }
        sendJson(ex, 200, out);
    }

    /* Copia de seguridad: data/copias/poketato-AAAA-MM-DD.zip con cuentas y partidas; se guardan las 14 últimas */
    static Path backup() throws IOException {
        Files.createDirectories(backupsDir);
        Path zip = backupsDir.resolve("poketato-" + java.time.LocalDate.now(ZONE) + ".zip");
        Path tmp = backupsDir.resolve("en-curso.zip.tmp");
        synchronized (LOCK) {
            try (java.util.zip.ZipOutputStream out = new java.util.zip.ZipOutputStream(Files.newOutputStream(tmp))) {
                List<Path> files = new ArrayList<>(List.of(usersFile, sessionsFile, runsFile, boardsFile));
                try (var saves = Files.list(savesDir)) { saves.filter(f -> f.toString().endsWith(".json")).forEach(files::add); }
                for (Path f : files) {
                    if (!Files.exists(f)) continue;
                    out.putNextEntry(new java.util.zip.ZipEntry(dataDir.relativize(f).toString().replace('\\', '/')));
                    out.write(Files.readAllBytes(f));
                    out.closeEntry();
                }
            }
        }
        Files.move(tmp, zip, StandardCopyOption.REPLACE_EXISTING);
        try (var old = Files.list(backupsDir)) {
            List<Path> all = old.filter(f -> f.getFileName().toString().matches("poketato-\\d{4}-\\d{2}-\\d{2}\\.zip")).sorted().toList();
            for (int i = 0; i < all.size() - BACKUPS_KEPT; i++) Files.deleteIfExists(all.get(i));
        }
        return zip;
    }

    static void backupQuietly() {
        try { log("Copia de seguridad: " + backup().getFileName()); }
        catch (Exception e) { System.err.println("  No se pudo hacer la copia de seguridad: " + e.getMessage()); }
    }

    static String arg(String[] a, int i) {
        if (a.length <= i) throw new ApiError(400, "Faltan datos. Escribe 'ayuda'.");
        return a[i];
    }

    static void gameAction(HttpExchange ex, String action) throws IOException {
        String key = requireUser(ex);
        Map<String, Object> body = body(ex);
        Map<String, Object> out;
        synchronized (LOCK) {
            if (user(key) == null) throw new ApiError(401, "La cuenta ya no existe.");
            Map<String, Object> p = loadProfile(key);
            out = Game.act(key, action, body, p);
            writeAtomic(saveFile(key), Json.write(p));
            if (action.startsWith("run-") || action.equals("reset")) writeRuns();
            if (action.equals("run-finish")) writeBoards();
            out.put("profile", p);
        }
        sendJson(ex, 200, out);
    }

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
