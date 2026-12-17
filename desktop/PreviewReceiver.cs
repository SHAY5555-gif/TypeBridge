using System;
using System.Globalization;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace TypeBridge.Desktop
{
    // The regular desktop app can reuse a receiver. Preview must only send
    // requests to its own child, even while Studio is still loading.
    internal sealed class PreviewReceiver : DelegatingHandler
    {
        private readonly Uri address;
        private volatile Func<bool> isRunning;

        internal PreviewReceiver(int port, HttpMessageHandler inner) : base(inner)
        {
            address = new Uri("http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture));
        }

        internal bool ObserveOutput(string line, Func<bool> childRunning)
        {
            if (line != "TypeBridge listening at " + address.GetLeftPart(UriPartial.Authority)
                || !childRunning()) return false;

            isRunning = childRunning;
            return true;
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var alive = isRunning;
            if (alive == null || !alive() || !address.IsBaseOf(request.RequestUri))
                throw new InvalidOperationException("PREVIEW_NOT_READY");
            return base.SendAsync(request, cancellationToken);
        }
    }
}
