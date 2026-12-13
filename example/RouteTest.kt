fun runCase(plan: List<Int>, expected: String) {
    val config = Config(listOf("A", "B"))
    val server = FakeServer()
    server.expect("A", plan[0])
    if (plan.size > 1) server.expect("B", plan[1])

    val result = try {
        askModel(config, server, "match")
    } catch (e: Failure) {
        "STOP ${e.code}"
    }
    check(result == expected)
    server.verify()
    println("${server.calls} => $result")
}

fun main() {
    runCase(listOf(0, 200), "OK")
    runCase(listOf(200), "OK")
    runCase(listOf(429, 200), "OK")
    runCase(listOf(429, 503), "STOP 503")
    runCase(listOf(401), "STOP 401")
}
