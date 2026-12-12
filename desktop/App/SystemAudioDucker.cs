using System;
using System.Runtime.InteropServices;

namespace TypeBridge.Desktop;

public sealed class SystemAudioDucker : IDisposable
{
    private static readonly Guid ClsidMmDeviceEnumerator = new("BCDE0395-E52F-467C-8E3D-C4579291692E");
    private static readonly Guid IidIAudioEndpointVolume = new("5CDF2C82-841E-4546-9722-0CF74078229A");

    private readonly object sync = new();
    private bool activeDuck;
    private float savedVolume = 1.0f;
    private bool savedMute;

    public bool IsDucked => activeDuck;

    public void Duck(double targetRatio = 0.18)
    {
        lock (sync)
        {
            if (activeDuck) return;
            try
            {
                var volume = GetMasterEndpointVolume();
                if (volume == null) return;
                try
                {
                    if (volume.GetMute(out bool muted) == 0 && volume.GetMasterVolumeLevelScalar(out float current) == 0)
                    {
                        savedMute = muted;
                        savedVolume = current;
                        if (!muted && current > 0.02f)
                        {
                            float ducked = (float)Math.Clamp(current * targetRatio, 0.02, current);
                            Guid ctx = Guid.Empty;
                            volume.SetMasterVolumeLevelScalar(ducked, ref ctx);
                        }
                        activeDuck = true;
                    }
                }
                finally
                {
                    Marshal.ReleaseComObject(volume);
                }
            }
            catch
            {
                activeDuck = false;
            }
        }
    }

    public void Restore()
    {
        lock (sync)
        {
            if (!activeDuck) return;
            activeDuck = false;
            try
            {
                var volume = GetMasterEndpointVolume();
                if (volume == null) return;
                try
                {
                    Guid ctx = Guid.Empty;
                    volume.SetMasterVolumeLevelScalar(Math.Clamp(savedVolume, 0.0f, 1.0f), ref ctx);
                    volume.SetMute(savedMute, ref ctx);
                }
                finally
                {
                    Marshal.ReleaseComObject(volume);
                }
            }
            catch
            {
                // Never crash or block transcription if audio endpoint changed.
            }
        }
    }

    public void Dispose() => Restore();

    private static IAudioEndpointVolume GetMasterEndpointVolume()
    {
        Type enumeratorType = Type.GetTypeFromCLSID(ClsidMmDeviceEnumerator);
        if (enumeratorType == null) return null;
        var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(enumeratorType);
        if (enumerator == null) return null;
        try
        {
            // eRender = 0, eMultimedia = 1
            int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out IMMDevice device);
            if (hr != 0 || device == null) return null;
            try
            {
                Guid iid = IidIAudioEndpointVolume;
                hr = device.Activate(ref iid, 23, IntPtr.Zero, out object activated);
                return hr == 0 ? activated as IAudioEndpointVolume : null;
            }
            finally
            {
                Marshal.ReleaseComObject(device);
            }
        }
        finally
        {
            Marshal.ReleaseComObject(enumerator);
        }
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object interfacePtr);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out uint channelCount);
        [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid eventContext);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid eventContext);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid eventContext);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid eventContext);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDb);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid eventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
}
