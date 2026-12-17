using System;
using System.Threading;
using System.Threading.Tasks;

namespace TypeBridge.Desktop
{
    // Capture remains available. Run up to two recognizers, but publish drafts
    // and paste in order, even if the second response arrives first.
    internal sealed class RecordingQueue
    {
        private readonly object sync = new object();
        private readonly SemaphoreSlim recognizers = new SemaphoreSlim(2, 2);
        private Task tail = Task.FromResult(true);
        private int pending;

        public int Count { get { lock (sync) return pending; } }
        public event Action Changed;

        private void NotifyChanged()
        {
            var handler = Changed;
            if (handler != null) handler();
        }

        private Turn Reserve()
        {
            Turn turn;
            lock (sync)
            {
                turn = new Turn(this, tail);
                // An abandoned turn must not let a subsequent delivery overtake its predecessor.
                tail = Task.WhenAll(tail, turn.Done.Task);
                pending++;
            }
            NotifyChanged();
            return turn;
        }

        public async Task<Turn> StartTranscriptionAsync()
        {
            var turn = Reserve();
            await recognizers.WaitAsync();
            turn.Slot = recognizers;
            return turn;
        }

        public async Task<IDisposable> EnterAsync()
        {
            var turn = Reserve();
            await turn.WaitForDeliveryAsync();
            return turn;
        }

        internal sealed class Turn : IDisposable
        {
            private RecordingQueue owner;
            private readonly Task previous;
            internal SemaphoreSlim Slot;
            internal readonly TaskCompletionSource<bool> Done =
                new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

            internal Turn(RecordingQueue owner, Task previous)
            {
                this.owner = owner;
                this.previous = previous;
            }

            public Task WaitForDeliveryAsync()
            {
                var slot = Interlocked.Exchange(ref Slot, null);
                if (slot != null) slot.Release();
                return previous;
            }

            public void Dispose()
            {
                var queue = Interlocked.Exchange(ref owner, null);
                if (queue == null) return;
                var slot = Interlocked.Exchange(ref Slot, null);
                if (slot != null) slot.Release();
                lock (queue.sync) queue.pending--;
                try { queue.NotifyChanged(); }
                finally { Done.SetResult(true); }
            }
        }
    }
}
