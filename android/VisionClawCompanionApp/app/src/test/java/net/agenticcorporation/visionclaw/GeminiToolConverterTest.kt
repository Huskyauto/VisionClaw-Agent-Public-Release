package net.agenticcorporation.visionclaw

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GeminiToolConverterTest {
    @Test
    fun convertsLiveGatewayDataCatalogWithoutCorruptingProperties() {
        val catalog = """
            {"object":"list","count":2,"mode":"voice-safe allowlist","data":[
              {"type":"function","function":{"name":"web_search","description":"Search",
                "parameters":{"type":"object","additionalProperties":false,
                  "properties":{"query":{"type":"string"}},"required":["query","ghost_field"]}}},
              {"type":"function","function":{"name":"create_memory","description":"Remember",
                "parameters":{"type":"object","properties":{
                  "text":{"type":["string","null"]},
                  "tags":{"type":"array","items":{"type":"string"}}}}}}
            ]}
        """.trimIndent()
        val tools = GeminiToolConverter.convertCatalog(catalog)
        val decls = tools.getJSONObject(0).getJSONArray("functionDeclarations")
        assertEquals(2, decls.length())
        assertEquals("web_search", decls.getJSONObject(0).getString("name"))

        val params = decls.getJSONObject(0).getJSONObject("parameters")
        assertEquals("OBJECT", params.getString("type"))
        assertFalse(params.has("additionalProperties"))

        // Critical regression check: properties map must ONLY contain declared property names
        val props = params.getJSONObject("properties")
        val propKeys = props.keys().asSequence().toSet()
        assertEquals(setOf("query"), propKeys)
        assertFalse(props.has("type"))
        assertFalse(props.has("properties"))
        assertEquals("STRING", props.getJSONObject("query").getString("type"))

        // Required must drop fields not present in properties
        val req = params.getJSONArray("required")
        assertEquals(1, req.length())
        assertEquals("query", req.getString(0))

        val memProps = decls.getJSONObject(1).getJSONObject("parameters").getJSONObject("properties")
        assertEquals(setOf("text", "tags"), memProps.keys().asSequence().toSet())
        val text = memProps.getJSONObject("text")
        assertEquals("STRING", text.getString("type"))
        assertTrue(text.getBoolean("nullable"))
    }

    @Test
    fun alsoAcceptsLegacyToolsKey() {
        val catalog = """
            {"count":1,"tools":[
              {"type":"function","function":{"name":"check_system_status","description":"Status",
                "parameters":{"type":"object","properties":{}}}}
            ]}
        """.trimIndent()
        val decls = GeminiToolConverter.convertCatalog(catalog)
            .getJSONObject(0).getJSONArray("functionDeclarations")
        assertEquals(1, decls.length())
        assertEquals("check_system_status", decls.getJSONObject(0).getString("name"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsCatalogWithoutDataOrTools() {
        GeminiToolConverter.convertCatalog("""{"count":0}""")
    }
}
