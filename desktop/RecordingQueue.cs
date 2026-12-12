using System;
using System.Threading;
using System.Threading.Tasks;

namespace TypeBridge.Desktop
{
    // Reserve a position before awaiting context, transcription or paste.
    // Each recording holds its turn through delivery, including error handling.
    internal sealed class RecordingQueue
    {
        private readonly object sync = new object();
        private Task tail = Task.FromResult(true);
        private int pending;

        public int Count { get { lock (sync) return pending; } }
        public event Action Changed;

        private void NotifyChanged()
        {
            var handler = Changed;
            if (handler != null) handler();
        }

        public async Task<IDisposable> EnterAsync()
        {
            var turn = new Turn(this);
            Task previous;
            lock (sync)
            {
                previous = tail;
                tail = turn.Done.Task;
                pending++;
            }
            NotifyChanged();
            await previous;
            return turn;
        }

        private sealed class Turn : IDisposable
        {
            private RecordingQueue owner;
            internal readonly TaskCompletionSource<bool> Done =
                new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

            internal Turn(RecordingQueue owner) { this.owner = owner; }

            public void Dispose()
            {
                var queue = Interlocked.Exchange(ref owner, null);
                if (queue == null) return;
                lock (queue.sync) queue.pending--;
                try { queue.NotifyChanged(); }
                finally { Done.SetResult(true); }
            }
        }
    }
}
