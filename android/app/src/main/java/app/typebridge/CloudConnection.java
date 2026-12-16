package app.typebridge;

import android.os.SystemClock;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;
import java.security.cert.CertificateException;

/** Only the official Cloud API has a second HTTPS origin. Never replay a body or an HTTP response. */
final class CloudConnection {
    static final String PRIMARY = "https://typebridge-cloud.vercel.app";
    static final String BACKUP = "https://typebridge.learning-feed.com";
    static final CloudConnection ROUTE = new CloudConnection();
    static final long RETRY_PRIMARY_MS = 2 * 60_000L;
    private volatile long preferBackupUntil;

    interface Opener {
        HttpURLConnection open(String address, int timeout) throws IOException;
    }

    private static boolean networkFailure(IOException failure) {
        if (failure instanceof SSLPeerUnverifiedException) return false;
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof CertificateException) return false;
        }
        return failure instanceof UnknownHostException || failure instanceof SocketException
                || failure instanceof SocketTimeoutException || failure instanceof SSLHandshakeException;
    }

    HttpURLConnection open(String address, int timeout, Opener opener) throws IOException {
        return openAt(address, timeout, opener, SystemClock.elapsedRealtime());
    }

    HttpURLConnection openAt(String address, int timeout, Opener opener, long now) throws IOException {
        if (!(address.startsWith(PRIMARY + "/api/") || address.startsWith(PRIMARY + "/demo/api/"))) {
            return opener.open(address, timeout);
        }
        String backup = BACKUP + address.substring(PRIMARY.length());
        boolean backupFirst = now < preferBackupUntil;
        try {
            return connect(backupFirst ? backup : address, Math.min(timeout, 2500), opener);
        } catch (IOException failure) {
            if (!networkFailure(failure)) throw failure;
            if (backupFirst) preferBackupUntil = 0;
            HttpURLConnection connection = connect(backupFirst ? address : backup, timeout, opener);
            if (!backupFirst) preferBackupUntil = now + RETRY_PRIMARY_MS;
            return connection;
        }
    }

    // The caller writes the payload and reads the response outside the retry boundary.
    private static HttpURLConnection connect(String address, int timeout, Opener opener) throws IOException {
        HttpURLConnection connection = opener.open(address, timeout);
        try {
            connection.connect();
            return connection;
        } catch (IOException failure) {
            connection.disconnect();
            throw failure;
        }
    }
}
