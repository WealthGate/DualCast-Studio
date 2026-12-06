using System;
using System.IO;
using System.Linq;
using System.Collections.Concurrent;
using System.Threading;
using System.Web.Script.Serialization;
using NAudio.Wave;

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            Console.OutputEncoding = new System.Text.UTF8Encoding(false);
            var json = new JavaScriptSerializer();
            if (args.Length == 1 && args[0] == "list")
            {
                Console.Write(json.Serialize(AsioOut.GetDriverNames()));
                return 0;
            }
            if (args.Length != 2) return 2;
            using (var driver = new AsioOut(args[1]))
            {
                int channels = driver.DriverInputChannelCount;
                var info = new {
                    inputs = Enumerable.Range(0, channels).Select(driver.AsioInputChannelName).ToArray(),
                    outputs = driver.DriverOutputChannelCount
                };
                if (args[0] == "describe")
                {
                    Console.Write(json.Serialize(info));
                    return 0;
                }
                if (args[0] != "capture" || channels < 1 || channels > 1024) return 2;
                int rate = new[] {48000, 44100, 96000, 88200, 192000}.First(driver.IsSampleRateSupported);
                driver.InitRecordAndPlayback(null, channels, rate);
                using (var queue = new BlockingCollection<float[]>(16))
                using (var writer = new BinaryWriter(Console.OpenStandardOutput()))
                {
                    driver.AudioAvailable += (sender, block) => {
                        var samples = new float[block.SamplesPerBuffer * channels];
                        block.GetAsInterleavedSamples(samples);
                        queue.TryAdd(samples);
                    };
                    driver.DriverResetRequest += (s,e) => Environment.Exit(3);
                    var metadata = System.Text.Encoding.UTF8.GetBytes(json.Serialize(info));
                    writer.Write(metadata.Length);
                    writer.Write(metadata);
                    writer.Write(rate);
                    writer.Write(channels);
                    writer.Flush();
                    new Thread(() => { Console.OpenStandardInput().ReadByte(); Environment.Exit(0); }) { IsBackground = true }.Start();
                    driver.Play();
                    // Pipe I/O stays off the ASIO callback thread.
                    foreach (var samples in queue.GetConsumingEnumerable())
                    {
                        var bytes = new byte[samples.Length * sizeof(float)];
                        Buffer.BlockCopy(samples, 0, bytes, 0, bytes.Length);
                        writer.Write(bytes);
                        writer.Flush();
                    }
                }
            }
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
