package app.typebridge;

import android.test.InstrumentationTestCase;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;

@SuppressWarnings("deprecation")
public final class CloudConnectionTest extends InstrumentationTestCase {
    private static final String PATH = "/api/speech/ticket";
    private static final String MAIN = CloudConnection.PRIMARY + PATH;
    private static final String ALT = CloudConnection.BACKUP + PATH;

    private static final class Probe implements CloudConnection.Opener {
        final List<String> requests = new ArrayList<>();
        IOException failure;
        int disconnected;

        @Override public HttpURLConnection open(String url, int timeout) throws IOException {
            requests.add(url);
            return new HttpURLConnection(new URL(url)) {
                @Override public void connect() throws IOException {
                    if (failure != null) {
                        IOException pending = failure;
                        failure = null;
                        throw pending;
                    }
                }
                @Override public void disconnect() { disconnected++; }
                @Override public boolean usingProxy() { return false; }
                @Override public int getResponseCode() throws IOException {
                    throw new SocketTimeoutException("after connection");
                }
            };
        }
    }

    public void testOnlyOfficialApiCanChangeOrigin() throws Exception {
        for (String url : new String[] { "http://127.0.0.1:4318/api/speech/ticket",
                "https://preview.example.invalid/api/status", CloudConnection.PRIMARY + ".invalid/api/speech/ticket",
                CloudConnection.PRIMARY + "@example.invalid/api/status", CloudConnection.PRIMARY + "/room/abcd/request" }) {
            Probe probe = new Probe();
            probe.failure = new UnknownHostException();
            var direct = new CloudConnection().openAt(url, 3000, probe, 10);
            try {
                direct.connect();
                fail("connection should fail");
            } catch (UnknownHostException expected) { }
            assertEquals(Arrays.asList(url), probe.requests);
        }
    }

    public void testEarlyNetworkFailureCachesOnlyTemporarily() throws Exception {
        for (IOException error : new IOException[] { new ConnectException(), new UnknownHostException(),
                new SocketTimeoutException(), new SSLHandshakeException("reset") }) {
            Probe probe = new Probe();
            CloudConnection route = new CloudConnection();
            probe.failure = error;
            assertEquals(ALT, route.openAt(MAIN, 3000, probe, 10).getURL().toString());
            assertEquals(1, probe.disconnected);
            assertEquals(ALT, route.openAt(MAIN, 3000, probe, 20).getURL().toString());
            assertEquals(MAIN, route.openAt(MAIN, 3000, probe, 10 + CloudConnection.RETRY_PRIMARY_MS).getURL().toString());
            assertEquals(Arrays.asList(MAIN, ALT, ALT, MAIN), probe.requests);
        }
    }

    public void testPrimaryRecoversIfBackupFailsAndPathStaysIntact() throws Exception {
        Probe probe = new Probe();
        var route = new CloudConnection();
        String suffix = "/demo/api/status?include=targets";
        String primary = CloudConnection.PRIMARY + suffix;
        String backup = CloudConnection.BACKUP + suffix;
        probe.failure = new ConnectException();
        assertEquals(backup, route.openAt(primary, 10000, probe, 1).getURL().toString());
        probe.failure = new ConnectException();
        assertEquals(primary, route.openAt(primary, 10000, probe, 2).getURL().toString());
        assertEquals(primary, route.openAt(primary, 10000, probe, 3).getURL().toString());
        assertEquals(Arrays.asList(primary, backup, backup, primary, primary), probe.requests);
    }

    public void testPostAfterConnectFailureWritesOnceAndDoesNotRetryHttpErrors() throws Exception {
        var local = InetAddress.getByName("127.0.0.1");
        try (var server = new ServerSocket(0, 2, local)) {
            int closedPort;
            try (var inactive = new ServerSocket(0, 1, local)) { closedPort = inactive.getLocalPort(); }
            server.setSoTimeout(5000);
            var receiver = new FutureTask<String>(() -> {
                try (var socket = server.accept()) {
                    socket.setSoTimeout(3000);
                    var input = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                    String request = input.readLine();
                    for (String header; (header = input.readLine()) != null && !header.isEmpty();) { }
                    String body = input.readLine();
                    socket.getOutputStream().write(("HTTP/1.1 503 Service Unavailable\r\n"
                            + "Content-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    return request + " " + body;
                }
            });
            new Thread(receiver, "cloud-test").start();
            List<String> requests = new ArrayList<>();
            byte[] payload = "{}\n".getBytes(StandardCharsets.US_ASCII);
            var connection = new CloudConnection().open(MAIN, 3000, (url, timeout) -> {
                requests.add(url);
                int port = MAIN.equals(url) ? closedPort : server.getLocalPort();
                var http = (HttpURLConnection) new URL("http://127.0.0.1:" + port + PATH).openConnection();
                http.setConnectTimeout(timeout);
                http.setReadTimeout(5000);
                http.setRequestMethod("POST");
                http.setDoOutput(true);
                http.setFixedLengthStreamingMode(payload.length);
                return http;
            });
            try {
                try (var output = connection.getOutputStream()) { output.write(payload); }
                assertEquals(503, connection.getResponseCode());
                assertEquals("POST " + PATH + " HTTP/1.1 {}", receiver.get(6, TimeUnit.SECONDS));
                assertEquals(Arrays.asList(MAIN, ALT), requests);
            } finally { connection.disconnect(); }
        }
    }

    public void testNoRetryOnBadCertificateOrResponseTimeout() throws Exception {
        SSLHandshakeException cert = new SSLHandshakeException("rejected");
        cert.initCause(new CertificateException());
        for (IOException error : new IOException[] { cert, new SSLPeerUnverifiedException("invalid"), null }) {
            Probe probe = new Probe();
            probe.failure = error;
            try {
                new CloudConnection().openAt(MAIN, 3000, probe, 10).getResponseCode();
                fail("failure was expected");
            } catch (IOException expected) {
                if (error != null) assertSame(error, expected);
                else assertTrue(expected instanceof SocketTimeoutException);
            }
            assertEquals(Arrays.asList(MAIN), probe.requests);
        }
    }
}
