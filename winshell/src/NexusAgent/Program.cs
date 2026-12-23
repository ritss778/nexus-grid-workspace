// NEXUS Agent entry point: runs as the "NexusAgent" Windows service (LocalSystem).
using Nexus.Agent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(o => o.ServiceName = "NexusAgent");
builder.Services.AddHostedService<Worker>();
builder.Build().Run();
