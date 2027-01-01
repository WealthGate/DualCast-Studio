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
            if (args.Length < 2 || args.Length > 3) return 2;
            using (var driver = new AsioOut(args[1]))
            {
                if (args[0] == "panel") { driver.ShowControlPanel(); return 0; }
                int channels = driver.DriverInputChannelCount;
                var info = new {
                    inputs = Enumerable.Range(0, channels).Select(driver.AsioInputChannelName).ToArray(),
                    outputs = driver.DriverOutputChannelCount,
                    rates = new[] {48000, 44100, 96000, 88200, 192000, 176400, 32000}.Where(driver.IsSampleRateSupported).ToArray()
                };
                if (args[0] == "describe")
                {
                    Console.Write(json.Serialize(info));
                    return 0;
                }
                if (args[0] != "capture" || channels < 1 || channels > 1024) return 2;
                int rate = args.Length == 3 && int.TryParse(args[2], out int requested) && requested > 0 ? requested : info.rates.First();
                if (!driver.IsSampleRateSupported(rate)) throw new ArgumentException("The ASIO driver does not support this sample rate.");
                driver.InitRecordAndPlayback(null, channels, rate);
                int blocks = Math.Max(8, Math.Min(512, rate / driver.FramesPerBuffer / 4));
                var free = new ConcurrentQueue<float[]>(Enumerable.Range(0, blocks).Select(i => new float[driver.FramesPerBuffer * channels]));
                using (var queue = new BlockingCollection<float[]>(blocks))
                using (var writer = new BinaryWriter(Console.OpenStandardOutput()))
                {
                    driver.AudioAvailable += (sender, block) => {
                        if (!free.TryDequeue(out var samples)) return;
                        block.GetAsInterleavedSamples(samples);
                        if (!queue.TryAdd(samples)) free.Enqueue(samples);
                    };
                    driver.DriverResetRequest += (s,e) => Environment.Exit(3);
                    var metadata = System.Text.Encoding.UTF8.GetBytes(json.Serialize(info));
                    writer.Write(metadata.Length);
                    writer.Write(metadata);
                    writer.Write(rate);
                    writer.Write(channels);
                    writer.Flush();
                    var pipeThread = new Thread(() => {
                        var bytes = new byte[driver.FramesPerBuffer * channels * sizeof(float)];
                        try {
                            foreach (var samples in queue.GetConsumingEnumerable()) {
                                Buffer.BlockCopy(samples, 0, bytes, 0, bytes.Length);
                                free.Enqueue(samples);
                                writer.Write(bytes);
                            }
                        } catch (IOException) { Environment.Exit(0); }
                    }) { IsBackground = true };
                    pipeThread.Start();
                    driver.Play();
                    string command;
                    while ((command = Console.ReadLine()) != null)
                        if (command == "panel") driver.ShowControlPanel();
                    driver.Stop();
                    queue.CompleteAdding();
                    pipeThread.Join();

                }
            }
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
