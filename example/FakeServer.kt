// 教学约定：0 表示超时，不是 HTTP 状态码。
class Failure(val code: Int) : Exception()

class FakeServer {
    val calls = mutableListOf<String>()
    private val queue = ArrayDeque<Pair<String, Int>>()

    fun expect(model: String, code: Int) {
        queue.addLast(model to code)
    }

    fun send(model: String): String {
        val (wanted, code) = queue.removeFirst()
        calls.add(model)
        check(model == wanted)
        if (code == 200) return "OK"
        throw Failure(code)
    }

    fun verify() = check(queue.isEmpty())
}
