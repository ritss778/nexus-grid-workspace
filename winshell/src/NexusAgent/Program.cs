// KILO-Shell Agent entry point: runs as the "NexusAgent" Windows service (LocalSystem).
using Nexus.Agent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(o => o.ServiceName = "NexusAgent");
builder.Services.AddHostedService<Worker>();
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(20));
try { builder.Build().Run(); }
catch (OperationCanceledException) { }      // a stop that took longer than the time limit is still a stop, not a crash
