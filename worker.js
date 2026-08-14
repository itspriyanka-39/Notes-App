const { Worker } = require("bullmq");

const worker = new Worker(
    "noteQueue",
    async function(job) {

        console.log("Background job received");

        console.log("Job name:", job.name);

        console.log("Job data:", job.data);

    },
    {
        connection: {
            host: "127.0.0.1",
            port: 6379
        }
    }
);

console.log("Worker is running...");